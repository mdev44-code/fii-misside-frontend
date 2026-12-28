import {Component, computed, HostListener, inject, OnInit, signal} from '@angular/core';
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
} from "../../../shared/models";
import {catchError, of} from "rxjs";

type ActionTab = 'deposit' | 'expense' | 'initialize' | 'arrears';

interface ArrearsEntry {
  month: number;
  year: number;
  checked: boolean;
  amount: number | null;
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

  // Tant que le solde n'est pas chargé, aucun onglet n'est actif : évite
  // d'exposer brièvement le formulaire de dépôt si la caisse n'est pas
  // encore initialisée.
  activeTab       = signal<ActionTab | null>(null);
  loading         = signal(false);
  errorMessage    = signal('');
  members         = signal<Member[]>([]);
  projects        = signal<Project[]>([]);
  balanceLoaded      = signal(false);
  balanceInitialized = signal(false);

  // L'onglet « Initialiser » n'apparaît que si le solde a été chargé
  // avec succès et que la caisse n'est pas encore initialisée.
  canShowInit = computed(() => this.balanceLoaded() && !this.balanceInitialized());

  // Les onglets Dépôt et Dépense ne sont disponibles qu'une fois la caisse
  // initialisée.
  canShowActions = computed(() => this.balanceLoaded() && this.balanceInitialized());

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

  // Membres éligibles pour ce mois (intersection members ∩ member_ids).
  eligibleMembers = computed(() => {
    const ids = new Set(this.eligibleMemberIds());
    return this.members().filter(m => ids.has(m.id));
  });

  // Familles ayant au moins un membre éligible, enrichies de remaining_count.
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

  // remaining_count de la famille actuellement sélectionnée (pour l'aperçu).
  selectedFamilyRemaining = computed<number>(() => {
    const sel = this.selectedFamily();
    if (!sel) return 0;
    return this.eligibleFamiliesInfo().find(e => e.id === sel.id)?.remaining_count ?? 0;
  });

  // ── État des dropdowns custom ────────────────────────────────
  openDropdown = signal<string | null>(null);

  // Valeurs sélectionnées (affichage)
  selectedMember  = signal<Member | null>(null);
  selectedProject = signal<Project | null>(null);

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

  // ── Arriérés ─────────────────────────────────────────────────
  arrearsLoaded       = signal(false);
  arrearsError        = signal(false);
  arrearsMode         = signal<ContributionMode>('free');
  arrearsFixedAmount  = signal<number | null>(null);
  arrearsMembers      = signal<ArrearsMember[]>([]);
  selectedArrearsMember = signal<ArrearsMember | null>(null);
  arrearsEntries      = signal<ArrearsEntry[]>([]);

  arrearsAllChecked = computed(() => {
    const e = this.arrearsEntries();
    return e.length > 0 && e.every(x => x.checked);
  });

  arrearsAnyChecked = computed(() => this.arrearsEntries().some(e => e.checked));

  arrearsCheckedCount = computed(() => this.arrearsEntries().filter(e => e.checked).length);

  arrearsTotal = computed<number>(() => {
    const entries = this.arrearsEntries();
    if (this.arrearsMode() === 'fixed') {
      const unit = this.arrearsFixedAmount() ?? 0;
      return this.arrearsCheckedCount() * unit;
    }
    return entries
      .filter(e => e.checked)
      .reduce((s, e) => s + (e.amount && e.amount > 0 ? e.amount : 0), 0);
  });

  // Peut soumettre : au moins un mois coché ET, en mode libre, chaque mois
  // coché a un montant strictement positif.
  canSubmitArrears = computed<boolean>(() => {
    if (this.loading()) return false;
    if (!this.selectedArrearsMember()) return false;
    const checked = this.arrearsEntries().filter(e => e.checked);
    if (checked.length === 0) return false;
    if (this.arrearsMode() === 'free') {
      return checked.every(e => e.amount !== null && e.amount > 0);
    }
    return true;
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

  ngOnInit() {
    const action = this.route.snapshot.queryParamMap.get('action');

    // L'onglet actif n'est fixé qu'après vérification du solde : si la caisse
    // n'est pas initialisée, les query params `deposit` et `expense` sont
    // ignorés pour garantir que les formulaires correspondants restent
    // inaccessibles.
    this.api.get<TreasuryBalance>('/treasury/balance')
      .pipe(catchError(() => of(null as TreasuryBalance | null)))
      .subscribe(balance => {
        if (!balance) return; // Erreur : ne rien afficher.
        this.balanceLoaded.set(true);
        const initialized = !!balance.initialized_at;
        this.balanceInitialized.set(initialized);

        if (!initialized) {
          this.activeTab.set('initialize');
          return;
        }

        // Caisse initialisée : respecte le query param.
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

    this.loadEligible();
    this.loadArrears();
  }

  // ── Arriérés : chargement ────────────────────────────────────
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
        this.arrearsMode.set(res.contribution_mode);
        this.arrearsFixedAmount.set(res.fixed_amount);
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
  }

  private setArrearsMember(m: ArrearsMember) {
    this.selectedArrearsMember.set(m);
    // Changer de membre réinitialise toujours les cases et les montants.
    this.arrearsEntries.set(
      m.months_due.map(x => ({ month: x.month, year: x.year, checked: false, amount: null }))
    );
  }

  selectArrearsMember(m: ArrearsMember, e: Event) {
    e.stopPropagation();
    this.setArrearsMember(m);
    this.errorMessage.set('');
    this.openDropdown.set(null);
  }

  toggleArrearsMonth(index: number) {
    this.arrearsEntries.update(entries =>
      entries.map((e, i) => i === index ? { ...e, checked: !e.checked } : e)
    );
  }

  toggleArrearsAll() {
    const next = !this.arrearsAllChecked();
    this.arrearsEntries.update(entries => entries.map(e => ({ ...e, checked: next })));
  }

  onArrearsAmountInput(index: number, event: Event) {
    const value = (event.target as HTMLInputElement).valueAsNumber;
    const next = isNaN(value) ? null : value;
    this.arrearsEntries.update(entries =>
      entries.map((e, i) => i === index ? { ...e, amount: next } : e)
    );
  }

  monthYearLabel(m: { month: number; year: number }): string {
    return `${this.monthLabel(m.month)} ${m.year}`;
  }

  submitArrears() {
    if (!this.canSubmitArrears()) return;
    const member = this.selectedArrearsMember();
    if (!member) return;

    this.loading.set(true);
    this.errorMessage.set('');

    const checked = this.arrearsEntries().filter(e => e.checked);
    const months: PayArrearsMonth[] = checked.map(e => {
      if (this.arrearsMode() === 'free') {
        return { month: e.month, year: e.year, amount: e.amount! };
      }
      return { month: e.month, year: e.year };
    });

    this.api.post('/treasury/arrears', { member_id: member.member_id, months }).subscribe({
      next: () => {
        this.toast.success('Arriérés enregistrés avec succès !');
        this.loading.set(false);
        this.router.navigate(['/treasury']);
      },
      error: (err) => {
        this.errorMessage.set(err?.error?.message ?? 'Une erreur est survenue.');
        this.loading.set(false);
        // En cas d'erreur serveur, on rafraîchit la liste (les arriérés
        // peuvent avoir évolué) et on repart d'une sélection propre.
        this.resetArrearsSelection();
        this.loadArrears();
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
      });
  }

  // ── Gestion dropdowns ────────────────────────────────────────
  toggleDropdown(name: string, e: Event) {
    e.stopPropagation();
    this.openDropdown.set(this.openDropdown() === name ? null : name);
  }

  selectMember(m: Member, e: Event) {
    e.stopPropagation();
    this.selectedMember.set(m);
    this.depositForm.patchValue({ member_id: m.id });
    this.openDropdown.set(null);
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
  }

  switchDepositTab(tab: 'individual' | 'family') {
    this.depositTab.set(tab);
    this.errorMessage.set('');
  }

  @HostListener('document:click')
  closeAllDropdowns() { this.openDropdown.set(null); }

  // ── Helpers ──────────────────────────────────────────────────
  switchTab(tab: ActionTab) {
    // Verrou : Dépôt, Dépense et Arriérés inaccessibles tant que la caisse
    // n'est pas initialisée.
    if (!this.balanceInitialized() && (tab === 'deposit' || tab === 'expense' || tab === 'arrears')) {
      return;
    }
    this.activeTab.set(tab);
    this.errorMessage.set('');
  }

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
    if (this.familyForm.invalid) { this.familyForm.markAllAsTouched(); return; }
    this.loading.set(true);
    this.errorMessage.set('');
    const { family_id, total_amount } = this.familyForm.getRawValue();
    const body = { family_id, total_amount };

    this.api.post<FamilyContributionResponse>(`/families/${family_id}/contribution`, body).subscribe({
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
        }
      },
    });
  }

  submitDeposit() {
    if (this.depositForm.invalid) { this.depositForm.markAllAsTouched(); return; }
    this.loading.set(true);
    this.errorMessage.set('');
    const { member_id, amount, description } = this.depositForm.getRawValue();
    const body: Record<string, unknown> = { member_id, amount };
    if (description.trim()) body['description'] = description.trim();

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
          this.depositForm.patchValue({ member_id: '' });
          this.loadEligible();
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
}
