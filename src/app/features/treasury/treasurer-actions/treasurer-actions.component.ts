import {Component, computed, HostListener, inject, OnInit, signal} from '@angular/core';
import {takeUntilDestroyed} from "@angular/core/rxjs-interop";
import {CommonModule} from "@angular/common";
import {FormBuilder, ReactiveFormsModule, Validators} from "@angular/forms";
import {ActivatedRoute, Router, RouterLink} from "@angular/router";
import {NavbarComponent} from "../../../shared/components/navbar/navbar.component";
import {BottomNavComponent} from "../../../shared/components/bottom-nav/bottom-nav.component";
import {FcfaPipe} from "../../../shared/pipes/fcfa.pipe";
import {PhonePipe} from "../../../shared/pipes/phone.pipe";
import {ApiService} from "../../../core/services/api.service";
import {ToastService} from "../../../core/services/toast.service";
import {
  Member, Project, Family, FamilyContributionResponse, TreasuryBalance,
  ArrearsMember, ArrearsResponse, ContributionMode, PayArrearsMonth,
  MonthDetail, MonthMember, UnclassifiedResponse,
} from "../../../shared/models";
import {catchError, of} from "rxjs";

type ActionTab = 'deposit' | 'expense' | 'initialize' | 'arrears';

interface ArrearsEntry {
  month: number;
  year: number;
  mode: ContributionMode;
  checked: boolean;
  amount: number | null;
  expected_amount: number | null;
}

interface EligibleFamilyEntry {
  id: string;
  remaining_count: number;
}

interface EligibleResponse {
  month: number;
  year: number;
  member_ids: string[];
  families: EligibleFamilyEntry[];
}

interface AssociationSettings {
  contribution_mode: ContributionMode;
  updated_at: string | null;
  updated_by_name: string | null;
}

interface FamilyMemberBreakdown {
  member_id: string;
  full_name: string;
  expected_amount: number;
}

interface FamilyBlocker {
  member_id: string;
  full_name: string;
  reason: 'no-category' | 'arrears';
}

@Component({
  selector: 'app-treasurer-actions',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, RouterLink, NavbarComponent, BottomNavComponent, FcfaPipe, PhonePipe],
  templateUrl: './treasurer-actions.component.html',
  styleUrl: './treasurer-actions.component.scss'
})
export class TreasurerActionsComponent implements OnInit {
  private fb     = inject(FormBuilder);
  private api    = inject(ApiService);
  private toast  = inject(ToastService);
  private route  = inject(ActivatedRoute);
  private router = inject(Router);

  activeTab       = signal<ActionTab | null>(null);
  loading         = signal(false);
  errorMessage    = signal('');
  members         = signal<Member[]>([]);
  projects        = signal<Project[]>([]);
  balanceLoaded      = signal(false);
  balanceInitialized = signal(false);

  // ── Mode de cotisation (chargé une fois) ─────────────────────
  contributionMode = signal<ContributionMode>('free');

  // ── Détail du mois en cours (mode fixe) ──────────────────────
  monthDetail = signal<MonthDetail | null>(null);
  monthDetailLoaded = signal(false);

  // ── Membres sans catégorie (source de vérité) ────────────────
  // Un membre a une catégorie s'il n'est PAS dans cette liste.
  // On ne se base plus sur `category_id` du détail du mois : il reste `null`
  // si le mois a été payé avant que le membre ne soit classé.
  unclassifiedIds = signal<Set<string>>(new Set<string>());
  unclassifiedLoaded = signal(false);

  // ── Sous-onglets cotisation : individuelle / famille ─────────
  depositTab = signal<'individual' | 'family'>('individual');

  // ── Familles ─────────────────────────────────────────────────
  families        = signal<Family[]>([]);
  selectedFamily  = signal<Family | null>(null);

  // ── Éligibles cotisation ─────────────────────────────────────
  eligibleLoaded      = signal(false);
  eligibleError       = signal(false);
  eligibleMonth       = signal<number>(new Date().getMonth() + 1);
  eligibleYear        = signal<number>(new Date().getFullYear());
  eligibleMemberIds   = signal<string[]>([]);
  eligibleFamiliesInfo = signal<EligibleFamilyEntry[]>([]);

  eligibleMembers = computed(() => {
    const ids = new Set(this.eligibleMemberIds());
    return this.members().filter(m => ids.has(m.id));
  });

  eligibleFamilies = computed<(Family & { remaining_count: number })[]>(() => {
    const byId = new Map(this.families().map(f => [f.id, f]));
    return this.eligibleFamiliesInfo()
      .filter(e => e.remaining_count > 0)
      .map(e => {
        const fam = byId.get(e.id);
        return fam ? { ...fam, remaining_count: e.remaining_count } : null;
      })
      .filter((f): f is Family & { remaining_count: number } => f !== null);
  });

  selectedFamilyRemaining = computed<number>(() => {
    const sel = this.selectedFamily();
    if (!sel) return 0;
    return this.eligibleFamiliesInfo().find(e => e.id === sel.id)?.remaining_count ?? 0;
  });

  openDropdown = signal<string | null>(null);

  // Valeurs sélectionnées (affichage)
  selectedMember  = signal<Member | null>(null);
  selectedProject = signal<Project | null>(null);

  // ── Infos membre pour dépôt individuel en mode fixe ──────────
  // Récupérées depuis monthDetail une fois qu'un membre est sélectionné.
  selectedMemberInfo = computed<MonthMember | null>(() => {
    const sel = this.selectedMember();
    const md = this.monthDetail();
    if (!sel || !md) return null;
    return md.members.find(m => m.member_id === sel.id) ?? null;
  });

  selectedMemberHasCategory = computed<boolean>(() => {
    if (this.contributionMode() !== 'fixed') return true;
    const sel = this.selectedMember();
    if (!sel) return true;
    // Source de vérité : la liste des non classés. `category_id` du détail du
    // mois est `null` si le membre a payé avant d'être rangé, ce qui ne doit
    // pas le faire passer pour "sans catégorie".
    return !this.unclassifiedIds().has(sel.id);
  });

  // Seuls les arriérés en mode "fixed" bloquent une cotisation courante.
  selectedMemberHasFixedArrears = computed<boolean>(() => {
    const sel = this.selectedMember();
    if (!sel) return false;
    const a = this.arrearsMembers().find(x => x.member_id === sel.id);
    if (!a) return false;
    return a.months_due.some(m => m.mode === 'fixed');
  });

  selectedMemberExpectedAmount = computed<number | null>(() =>
    this.selectedMemberInfo()?.expected_amount ?? null
  );

  // Peut soumettre le dépôt individuel :
  // - mode libre : montant > 0 saisi
  // - mode fixe : membre sélectionné, a catégorie, pas d'arriérés, et expected_amount > 0
  depositForm = this.fb.nonNullable.group({
    member_id:          ['', Validators.required],
    amount:             [null as number | null, [Validators.required, Validators.min(1)]],
    description:        ['', [Validators.maxLength(100)]],
  });

  expenseForm = this.fb.nonNullable.group({
    amount:      [null as number | null, [Validators.required, Validators.min(1)]],
    description: ['', [Validators.required, Validators.minLength(5), Validators.maxLength(100)]],
    project_id:  [''],
  });

  initForm = this.fb.nonNullable.group({
    initial_balance: [null as number | null, [Validators.required, Validators.min(0)]],
  });

  familyForm = this.fb.nonNullable.group({
    family_id:    ['', Validators.required],
    total_amount: [null as number | null, [Validators.required, Validators.min(1)]],
  });

  // Les montants saisis sont exposés comme signaux : les computed ci-dessous
  // ne peuvent pas lire directement un AbstractControl (non réactif), sinon
  // le bouton Submit ne se réactive pas quand l'utilisateur tape.
  private depositAmount = signal<number | null>(this.depositForm.controls.amount.value);
  private familyTotalAmount = signal<number | null>(this.familyForm.controls.total_amount.value);

  constructor() {
    this.depositForm.controls.amount.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe(v => this.depositAmount.set(v));
    this.familyForm.controls.total_amount.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe(v => this.familyTotalAmount.set(v));
  }

  canSubmitDeposit = computed<boolean>(() => {
    if (this.loading()) return false;
    if (!this.selectedMember()) return false;
    if (this.contributionMode() === 'fixed') {
      // En mode fixe : catégorie requise, pas d'arriérés fixed, montant attendu.
      if (!this.selectedMemberHasCategory()) return false;
      if (this.selectedMemberHasFixedArrears()) return false;
      const amt = this.selectedMemberExpectedAmount();
      return amt !== null && amt > 0;
    }
    // Mode libre : montant saisi strictement positif.
    const amount = this.depositAmount();
    return amount !== null && amount > 0;
  });

  // ── Arriérés ─────────────────────────────────────────────────
  arrearsLoaded       = signal(false);
  arrearsError        = signal(false);
  arrearsMembers      = signal<ArrearsMember[]>([]);
  selectedArrearsMember = signal<ArrearsMember | null>(null);
  arrearsEntries      = signal<ArrearsEntry[]>([]);
  includeCurrent      = signal(false);

  arrearsCheckedCount = computed(() => this.arrearsEntries().filter(e => e.checked).length);

  arrearsFixedEntries = computed(() => this.arrearsEntries().filter(e => e.mode === 'fixed'));
  arrearsFreeEntries  = computed(() => this.arrearsEntries().filter(e => e.mode === 'free'));

  arrearsHasFree  = computed(() => this.arrearsFreeEntries().length > 0);
  arrearsHasFixed = computed(() => this.arrearsFixedEntries().length > 0);

  // Vrai si tous les mois en mode "fixed" sont cochés (vacuously vrai si aucun).
  allFixedChecked = computed<boolean>(() =>
    this.arrearsFixedEntries().every(e => e.checked)
  );

  arrearsAnyChecked = computed(() => this.arrearsEntries().some(e => e.checked));

  // Membre sélectionné a-t-il une catégorie (nécessaire pour mois "fixed" et
  // mois en cours). Source de vérité : la liste des non classés. On ne lit
  // plus `category_id` du détail du mois : il reste `null` quand le membre
  // a payé AVANT d'être rangé, et ferait croire à tort qu'il n'a pas de
  // catégorie.
  selectedArrearsMemberHasCategory = computed<boolean>(() => {
    const sel = this.selectedArrearsMember();
    if (!sel) return true;
    if (!this.unclassifiedLoaded()) return true;  // on ne bloque pas tant qu'on ne sait pas
    return !this.unclassifiedIds().has(sel.member_id);
  });

  // Statut du mois en cours pour le membre sélectionné.
  selectedArrearsCurrentStatus = computed<'paid' | 'pending' | 'unpaid' | 'unknown'>(() => {
    const sel = this.selectedArrearsMember();
    const md = this.monthDetail();
    if (!sel || !md) return 'unknown';
    return md.members.find(m => m.member_id === sel.member_id)?.status ?? 'unknown';
  });

  // Montant attendu du mois en cours pour le membre sélectionné.
  selectedArrearsCurrentExpected = computed<number | null>(() => {
    const sel = this.selectedArrearsMember();
    const md = this.monthDetail();
    if (!sel || !md) return null;
    return md.members.find(m => m.member_id === sel.member_id)?.expected_amount ?? null;
  });

  // "Inclure le mois en cours" exige :
  // - le réglage est en mode fixed (sinon le mois en cours est libre),
  // - tous les mois FIXED (pas les free) sont cochés,
  // - le mois en cours n'est pas déjà payé,
  // - le membre a une catégorie (nécessaire pour le mois en cours fixe).
  canIncludeCurrent = computed<boolean>(() => {
    if (this.contributionMode() !== 'fixed') return false;
    if (!this.selectedArrearsMember()) return false;
    if (!this.selectedArrearsMemberHasCategory()) return false;
    if (!this.allFixedChecked()) return false;
    const s = this.selectedArrearsCurrentStatus();
    return s === 'pending' || s === 'unpaid';
  });

  // Y a-t-il un mois "fixed" ou un mois courant à payer : utilisé pour
  // décider d'afficher l'avertissement "sans catégorie".
  arrearsNeedsCategoryContext = computed<boolean>(() => {
    if (this.arrearsHasFixed()) return true;
    // Mois en cours payable si mode fixed et statut pending/unpaid
    if (this.contributionMode() === 'fixed') {
      const s = this.selectedArrearsCurrentStatus();
      return s === 'pending' || s === 'unpaid';
    }
    return false;
  });

  arrearsTotal = computed<number>(() => {
    const entries = this.arrearsEntries();
    const fixedSum = entries
      .filter(e => e.checked && e.mode === 'fixed')
      .reduce((s, e) => s + (e.expected_amount ?? 0), 0);
    const freeSum = entries
      .filter(e => e.checked && e.mode === 'free')
      .reduce((s, e) => s + (e.amount && e.amount > 0 ? e.amount : 0), 0);
    const cur = this.includeCurrent() ? (this.selectedArrearsCurrentExpected() ?? 0) : 0;
    return fixedSum + freeSum + cur;
  });

  canSubmitArrears = computed<boolean>(() => {
    if (this.loading()) return false;
    if (!this.selectedArrearsMember()) return false;

    const entries = this.arrearsEntries();
    const checked = entries.filter(e => e.checked);
    // `months` ne peut pas être vide : il faut au moins un mois coché.
    if (checked.length === 0) return false;

    // Chaque mois free coché doit avoir un montant strictement positif.
    const freeOk = checked
      .filter(e => e.mode === 'free')
      .every(e => e.amount !== null && e.amount > 0);
    if (!freeOk) return false;

    // Si un mois fixed est coché ou que le mois en cours est inclus,
    // le membre doit avoir une catégorie.
    const needsCategory = checked.some(e => e.mode === 'fixed') || this.includeCurrent();
    if (needsCategory && !this.selectedArrearsMemberHasCategory()) return false;

    return true;
  });

  // ── Famille (mode fixe) : membres éligibles et bloquants ─────
  // Membres du groupe famille à cotiser ce mois (status != paid et catégorie ok).
  // "Avoir une catégorie" = ne pas être dans la liste des non classés.
  selectedFamilyPendingBreakdown = computed<FamilyMemberBreakdown[]>(() => {
    const fam = this.selectedFamily();
    const md = this.monthDetail();
    if (!fam || !md) return [];
    const famIds = new Set(fam.members.map(m => m.member_id));
    const unclassified = this.unclassifiedIds();
    return md.members
      .filter(x => famIds.has(x.member_id))
      .filter(x => x.status !== 'paid')
      .filter(x => !unclassified.has(x.member_id) && x.expected_amount !== null && x.expected_amount > 0)
      .map(x => ({
        member_id: x.member_id,
        full_name: x.full_name,
        expected_amount: x.expected_amount!,
      }));
  });

  selectedFamilyFixedTotal = computed<number>(() =>
    this.selectedFamilyPendingBreakdown().reduce((s, x) => s + x.expected_amount, 0)
  );

  // Membres bloquants : sans catégorie, ou avec des arriérés en mode "fixed"
  // (les arriérés "free" n'empêchent pas la cotisation familiale).
  // Les membres déjà payés ce mois sont ignorés : ils ne reçoivent plus de
  // cotisation familiale, donc leur état ne doit pas bloquer les autres.
  selectedFamilyBlockers = computed<FamilyBlocker[]>(() => {
    const fam = this.selectedFamily();
    const md = this.monthDetail();
    if (!fam) return [];
    const arrearsByMember = new Map<string, ArrearsMember>();
    this.arrearsMembers().forEach(a => arrearsByMember.set(a.member_id, a));
    const unclassified = this.unclassifiedIds();
    const unclassifiedReady = this.unclassifiedLoaded();
    const blockers: FamilyBlocker[] = [];
    for (const m of fam.members) {
      const info = md?.members.find(x => x.member_id === m.member_id);
      // Déjà payé ce mois : on ne traite plus ce membre.
      if (info?.status === 'paid') continue;
      // "Sans catégorie" = présent dans la liste des non classés. On ne fait
      // le constat qu'une fois la liste chargée pour éviter de bloquer à vide.
      if (unclassifiedReady && unclassified.has(m.member_id)) {
        blockers.push({ member_id: m.member_id, full_name: m.full_name, reason: 'no-category' });
        continue;
      }
      const ar = arrearsByMember.get(m.member_id);
      if (ar && ar.months_due.some(x => x.mode === 'fixed')) {
        blockers.push({ member_id: m.member_id, full_name: m.full_name, reason: 'arrears' });
      }
    }
    return blockers;
  });

  // Y a-t-il parmi les bloquants au moins un membre sans catégorie / avec arriérés.
  // Utilisé pour n'afficher les actions "Paramètres" / "Aller aux arriérés"
  // que quand elles sont pertinentes.
  familyBlockersHasNoCategory = computed<boolean>(() =>
    this.selectedFamilyBlockers().some(b => b.reason === 'no-category')
  );
  familyBlockersHasArrears = computed<boolean>(() =>
    this.selectedFamilyBlockers().some(b => b.reason === 'arrears')
  );

  canSubmitFamily = computed<boolean>(() => {
    if (this.loading()) return false;
    if (!this.selectedFamily()) return false;
    if (this.contributionMode() === 'fixed') {
      return this.selectedFamilyBlockers().length === 0 && this.selectedFamilyPendingBreakdown().length > 0;
    }
    // Mode libre : montant total saisi strictement positif.
    const total = this.familyTotalAmount();
    return total !== null && total > 0;
  });

  private monthLabels = [
    'Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin',
    'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre',
  ];

  initials(name: string): string {
    return name.split(' ').slice(0, 2).map(n => n[0]?.toUpperCase() ?? '').join('');
  }

  monthLabel(v: number): string {
    return this.monthLabels[v - 1] ?? '';
  }

  monthYearLabel(m: { month: number; year: number }): string {
    return `${this.monthLabel(m.month)} ${m.year}`;
  }

  ngOnInit() {
    const action = this.route.snapshot.queryParamMap.get('action');

    this.api.get<TreasuryBalance>('/treasury/balance')
      .pipe(catchError(() => of(null as TreasuryBalance | null)))
      .subscribe(balance => {
        if (!balance) return;
        this.balanceLoaded.set(true);
        const initialized = !!balance.initialized_at;
        this.balanceInitialized.set(initialized);

        if (!initialized) {
          this.activeTab.set('initialize');
          return;
        }

        if (action === 'expense') {
          this.activeTab.set('expense');
        } else if (action === 'arrears') {
          this.activeTab.set('arrears');
        } else {
          this.activeTab.set('deposit');
        }
      });

    this.api.get<Member[]>('/members')
      .pipe(catchError(() => of([] as Member[])))
      .subscribe(m => this.members.set(m));

    this.api.get<Project[]>('/projects')
      .pipe(catchError(() => of([] as Project[])))
      .subscribe(p => this.projects.set(p));

    this.api.get<Family[]>('/families')
      .pipe(catchError(() => of([] as Family[])))
      .subscribe(f => this.families.set(f));

    this.api.get<AssociationSettings>('/contributions/settings')
      .pipe(catchError(() => of(null as AssociationSettings | null)))
      .subscribe(s => {
        if (s) this.contributionMode.set(s.contribution_mode);
      });

    this.loadEligible();
    this.loadArrears();
    this.loadMonthDetail();
    this.loadUnclassified();
  }

  private loadUnclassified() {
    this.unclassifiedLoaded.set(false);
    this.api.get<UnclassifiedResponse>('/contributions/unclassified')
      .pipe(catchError(() => of<UnclassifiedResponse | null>(null)))
      .subscribe(res => {
        const ids = new Set((res?.members ?? []).map(m => m.member_id));
        this.unclassifiedIds.set(ids);
        this.unclassifiedLoaded.set(true);
      });
  }

  private loadMonthDetail() {
    this.monthDetailLoaded.set(false);
    const y = this.eligibleYear();
    const m = this.eligibleMonth();
    this.api.get<MonthDetail>(`/contributions/months/${y}/${m}`)
      .pipe(catchError(() => of<MonthDetail | null>(null)))
      .subscribe(md => {
        this.monthDetail.set(md);
        this.monthDetailLoaded.set(true);
      });
  }

  loadArrears() {
    this.arrearsError.set(false);
    this.arrearsLoaded.set(false);
    this.api.get<ArrearsResponse>('/treasury/arrears')
      .pipe(catchError(() => of(null as ArrearsResponse | null)))
      .subscribe(res => {
        if (!res) {
          this.arrearsError.set(true);
          this.arrearsMembers.set([]);
          return;
        }
        this.arrearsMembers.set(res.members ?? []);
        // Si le membre sélectionné n'est plus dans la liste ou n'a plus
        // d'arriérés, on nettoie la sélection.
        const sel = this.selectedArrearsMember();
        if (sel) {
          const fresh = (res.members ?? []).find(m => m.member_id === sel.member_id);
          if (!fresh) {
            this.resetArrearsSelection();
          } else {
            this.setArrearsMember(fresh);
          }
        }
        this.arrearsLoaded.set(true);
      });
  }

  private resetArrearsSelection() {
    this.selectedArrearsMember.set(null);
    this.arrearsEntries.set([]);
    this.includeCurrent.set(false);
  }

  private setArrearsMember(m: ArrearsMember) {
    this.selectedArrearsMember.set(m);
    this.includeCurrent.set(false);

    // Tri : du plus ancien au plus récent. Le tri par date est utile dans les
    // deux modes pour un affichage lisible ; la règle "sans trou" ne s'applique
    // qu'au sous-ensemble "fixed".
    const sorted = [...m.months_due].sort(
      (a, b) => a.year !== b.year ? a.year - b.year : a.month - b.month
    );

    this.arrearsEntries.set(
      sorted.map(x => ({
        month: x.month,
        year: x.year,
        mode: x.mode,
        checked: false,
        amount: null,
        expected_amount: x.expected_amount ?? null,
      }))
    );
  }

  selectArrearsMember(m: ArrearsMember, e: Event) {
    e.stopPropagation();
    this.setArrearsMember(m);
    this.errorMessage.set('');
    this.openDropdown.set(null);
  }

  // La règle "sans trou, du plus ancien" ne s'applique qu'aux mois FIXED :
  // - cocher un mois fixed coche aussi tous les mois fixed plus anciens ;
  // - décocher un mois fixed décoche aussi tous les mois fixed plus récents.
  // Les mois FREE se cochent et décochent librement.
  toggleArrearsMonth(index: number) {
    const entries = this.arrearsEntries();
    const target = entries[index];
    if (!target) return;

    if (target.mode === 'free') {
      this.arrearsEntries.set(
        entries.map((e, i) => i === index ? { ...e, checked: !e.checked } : e)
      );
      return;
    }

    // target.mode === 'fixed' — la règle s'applique sur le sous-ensemble fixed,
    // trié oldest-first (déjà le cas car on trie à l'insertion dans
    // setArrearsMember).
    const willCheck = !target.checked;
    // Indices globaux des mois fixed, dans leur ordre (oldest-first).
    const fixedIdx = entries
      .map((e, i) => ({ e, i }))
      .filter(x => x.e.mode === 'fixed')
      .map(x => x.i);
    const targetFixedPos = fixedIdx.indexOf(index);
    if (targetFixedPos < 0) return;

    const checkedAtFixed = new Map<number, boolean>();
    fixedIdx.forEach((gi, fp) => {
      if (willCheck) {
        // Coche fp ∈ [0..targetFixedPos].
        if (fp <= targetFixedPos) checkedAtFixed.set(gi, true);
        else checkedAtFixed.set(gi, entries[gi].checked);
      } else {
        // Décoche fp ∈ [targetFixedPos..end].
        if (fp >= targetFixedPos) checkedAtFixed.set(gi, false);
        else checkedAtFixed.set(gi, entries[gi].checked);
      }
    });

    this.arrearsEntries.set(
      entries.map((e, i) => {
        if (e.mode === 'fixed') return { ...e, checked: checkedAtFixed.get(i) ?? e.checked };
        return e;
      })
    );

    // Si tous les mois fixed ne sont plus cochés, "inclure le mois en cours"
    // n'est plus permis.
    if (!this.allFixedChecked()) this.includeCurrent.set(false);
  }

  // "Tout sélectionner" coche tous les mois fixed ET free. Les contraintes
  // de validation (montant free > 0, catégorie pour fixed) seront vérifiées
  // à la soumission.
  toggleArrearsAll() {
    const next = !(this.arrearsEntries().every(e => e.checked) && this.arrearsEntries().length > 0);
    this.arrearsEntries.update(entries => entries.map(e => ({ ...e, checked: next })));
    if (!next) this.includeCurrent.set(false);
  }

  // Vrai si TOUS les mois (fixed + free) sont cochés : utilisé par le libellé
  // du bouton "Tout sélectionner / Tout désélectionner".
  arrearsAllChecked = computed<boolean>(() => {
    const e = this.arrearsEntries();
    return e.length > 0 && e.every(x => x.checked);
  });

  onArrearsAmountInput(index: number, event: Event) {
    const value = (event.target as HTMLInputElement).valueAsNumber;
    const next = isNaN(value) ? null : value;
    this.arrearsEntries.update(entries =>
      entries.map((e, i) => i === index ? { ...e, amount: next } : e)
    );
  }

  toggleIncludeCurrent() {
    if (!this.canIncludeCurrent() && !this.includeCurrent()) return;
    this.includeCurrent.update(v => !v);
  }

  submitArrears() {
    if (!this.canSubmitArrears()) return;
    const member = this.selectedArrearsMember();
    if (!member) return;

    this.loading.set(true);
    this.errorMessage.set('');

    // Payload par mois selon son propre mode :
    // - fixed : { month, year }
    // - free  : { month, year, amount }
    const months: PayArrearsMonth[] = this.arrearsEntries()
      .filter(e => e.checked)
      .map(e => e.mode === 'free'
        ? { month: e.month, year: e.year, amount: e.amount! }
        : { month: e.month, year: e.year }
      );

    const body: Record<string, unknown> = { member_id: member.member_id, months };
    if (this.contributionMode() === 'fixed') {
      body['include_current'] = this.includeCurrent();
    }

    this.api.post('/treasury/arrears', body).subscribe({
      next: () => {
        this.toast.success('Arriérés enregistrés avec succès !');
        this.loading.set(false);
        this.router.navigate(['/treasury']);
      },
      error: (err) => {
        this.errorMessage.set(err?.error?.message ?? 'Une erreur est survenue.');
        this.loading.set(false);
        this.resetArrearsSelection();
        this.loadArrears();
        this.loadUnclassified();
      },
    });
  }

  loadEligible() {
    this.eligibleError.set(false);
    this.eligibleLoaded.set(false);
    this.api.get<EligibleResponse>('/treasury/eligible')
      .pipe(catchError(() => of(null as EligibleResponse | null)))
      .subscribe(res => {
        if (!res) {
          this.eligibleError.set(true);
          this.eligibleMemberIds.set([]);
          this.eligibleFamiliesInfo.set([]);
          return;
        }
        this.eligibleMonth.set(res.month);
        this.eligibleYear.set(res.year);
        this.eligibleMemberIds.set(res.member_ids ?? []);
        this.eligibleFamiliesInfo.set(res.families ?? []);
        this.eligibleLoaded.set(true);
        // Recharger le détail du mois quand la période est confirmée
        // par le serveur.
        this.loadMonthDetail();
      });
  }

  toggleDropdown(name: string, e: Event) {
    e.stopPropagation();
    this.openDropdown.set(this.openDropdown() === name ? null : name);
  }

  selectMember(m: Member, e: Event) {
    e.stopPropagation();
    this.selectedMember.set(m);
    this.depositForm.patchValue({ member_id: m.id });
    this.openDropdown.set(null);
    this.errorMessage.set('');
    // En mode fixe, préremplit le montant attendu (lecture seule).
    if (this.contributionMode() === 'fixed') {
      const info = this.monthDetail()?.members.find(x => x.member_id === m.id);
      this.depositForm.patchValue({ amount: info?.expected_amount ?? null });
    }
  }

  selectProject(p: Project | null, e: Event) {
    e.stopPropagation();
    this.selectedProject.set(p);
    this.expenseForm.patchValue({ project_id: p?.id ?? '' });
    this.openDropdown.set(null);
  }

  selectFamily(f: Family, e: Event) {
    e.stopPropagation();
    this.selectedFamily.set(f);
    this.familyForm.patchValue({ family_id: f.id });
    this.openDropdown.set(null);
    this.errorMessage.set('');
  }

  switchDepositTab(tab: 'individual' | 'family') {
    this.depositTab.set(tab);
    this.errorMessage.set('');
  }

  @HostListener('document:click')
  closeAllDropdowns() { this.openDropdown.set(null); }

  isDepositInvalid(field: string): boolean {
    const ctrl = this.depositForm.get(field);
    return !!(ctrl?.invalid && ctrl?.touched);
  }

  isExpenseInvalid(field: string): boolean {
    const ctrl = this.expenseForm.get(field);
    return !!(ctrl?.invalid && ctrl?.touched);
  }

  isInitInvalid(field: string): boolean {
    const ctrl = this.initForm.get(field);
    return !!(ctrl?.invalid && ctrl?.touched);
  }

  isFamilyInvalid(field: string): boolean {
    const ctrl = this.familyForm.get(field);
    return !!(ctrl?.invalid && ctrl?.touched);
  }

  submitFamilyDeposit() {
    if (!this.canSubmitFamily()) return;

    const familyId = this.selectedFamily()?.id;
    if (!familyId) return;

    this.loading.set(true);
    this.errorMessage.set('');

    // Mode fixe : corps = { family_id } (sans total_amount).
    // Mode libre : corps = { family_id, total_amount }.
    const body: Record<string, unknown> = { family_id: familyId };
    if (this.contributionMode() === 'free') {
      if (this.familyForm.invalid) { this.familyForm.markAllAsTouched(); this.loading.set(false); return; }
      body['total_amount'] = this.familyForm.getRawValue().total_amount;
    }

    this.api.post<FamilyContributionResponse>(`/families/${familyId}/contribution`, body).subscribe({
      next: (res) => {
        this.toast.success(res.message ?? 'Cotisation familiale enregistrée !');
        this.loading.set(false);
        this.router.navigate(['/treasury']);
      },
      error: (err) => {
        this.errorMessage.set(err?.error?.message ?? 'Une erreur est survenue.');
        this.loading.set(false);
        if (err?.status === 409) {
          this.selectedFamily.set(null);
          this.familyForm.patchValue({ family_id: '' });
          this.loadEligible();
          this.loadMonthDetail();
          this.loadUnclassified();
        }
      },
    });
  }

  submitDeposit() {
    if (!this.canSubmitDeposit()) return;

    this.loading.set(true);
    this.errorMessage.set('');

    const member_id = this.selectedMember()?.id;
    if (!member_id) { this.loading.set(false); return; }

    let amount: number;
    if (this.contributionMode() === 'fixed') {
      amount = this.selectedMemberExpectedAmount()!;
    } else {
      if (this.depositForm.invalid) { this.depositForm.markAllAsTouched(); this.loading.set(false); return; }
      amount = this.depositForm.getRawValue().amount!;
    }

    const description = this.depositForm.getRawValue().description.trim();
    const body: Record<string, unknown> = { member_id, amount };
    if (description) body['description'] = description;

    this.api.post('/treasury/deposit', body).subscribe({
      next: () => {
        this.toast.success('Cotisation enregistrée avec succès !');
        this.loading.set(false);
        this.router.navigate(['/treasury']);
      },
      error: (err) => {
        this.errorMessage.set(err?.error?.message ?? 'Une erreur est survenue.');
        this.loading.set(false);
        if (err?.status === 409) {
          this.selectedMember.set(null);
          this.depositForm.patchValue({ member_id: '', amount: null });
          this.loadEligible();
          this.loadMonthDetail();
          this.loadUnclassified();
        }
      },
    });
  }

  submitExpense() {
    if (this.expenseForm.invalid) { this.expenseForm.markAllAsTouched(); return; }
    this.loading.set(true);
    this.errorMessage.set('');
    const { amount, description, project_id } = this.expenseForm.getRawValue();
    const body: Record<string, unknown> = { amount, description };
    if (project_id) body['project_id'] = project_id;

    this.api.post('/treasury/expense', body).subscribe({
      next: () => {
        this.toast.success('Dépense enregistrée avec succès !');
        this.loading.set(false);
        this.router.navigate(['/treasury']);
      },
      error: (err) => {
        this.errorMessage.set(err?.error?.message ?? 'Une erreur est survenue.');
        this.loading.set(false);
      },
    });
  }

  submitInit() {
    if (this.initForm.invalid) { this.initForm.markAllAsTouched(); return; }
    this.loading.set(true);
    this.errorMessage.set('');
    const { initial_balance } = this.initForm.getRawValue();

    this.api.post('/treasury/init', { initial_balance }).subscribe({
      next: () => {
        this.balanceInitialized.set(true);
        this.toast.success('Caisse initialisée avec succès !');
        this.loading.set(false);
        this.router.navigate(['/treasury']);
      },
      error: (err) => {
        const msg = err?.error?.message ?? 'Une erreur est survenue.';
        if (err?.status === 409) {
          this.balanceInitialized.set(true);
          this.activeTab.set('deposit');
          this.toast.error(msg);
        } else {
          this.errorMessage.set(msg);
        }
        this.loading.set(false);
      },
    });
  }

  goToArrearsTab() {
    this.activeTab.set('arrears');
    this.errorMessage.set('');
  }
}
