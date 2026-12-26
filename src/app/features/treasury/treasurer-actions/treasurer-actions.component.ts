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
import {Member, Project, Family, FamilyContributionResponse, TreasuryBalance} from "../../../shared/models";
import {catchError, of} from "rxjs";

type ActionTab = 'deposit' | 'expense' | 'initialize';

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

  // ── État des dropdowns custom ────────────────────────────────
  openDropdown = signal<string | null>(null);

  // Valeurs sélectionnées (affichage)
  selectedMember  = signal<Member | null>(null);
  selectedMonth   = signal<number>(new Date().getMonth() + 1);
  selectedYear    = signal<number>(new Date().getFullYear());
  selectedProject = signal<Project | null>(null);

  depositForm = this.fb.nonNullable.group({
    member_id:          ['', Validators.required],
    amount:             [null as number | null, [Validators.required, Validators.min(1)]],
    description:        [''],
    contribution_month: [new Date().getMonth() + 1],
    contribution_year:  [new Date().getFullYear()],
  });

  expenseForm = this.fb.nonNullable.group({
    amount:      [null as number | null, [Validators.required, Validators.min(1)]],
    description: ['', [Validators.required, Validators.minLength(5)]],
    project_id:  [''],
  });

  initForm = this.fb.nonNullable.group({
    initial_balance: [null as number | null, [Validators.required, Validators.min(0)]],
  });

  familyForm = this.fb.nonNullable.group({
    family_id:          ['', Validators.required],
    total_amount:       [null as number | null, [Validators.required, Validators.min(1)]],
    contribution_month: [new Date().getMonth() + 1],
    contribution_year:  [new Date().getFullYear()],
  });

  months = [
    { value: 1, label: 'Janvier' }, { value: 2, label: 'Février' },
    { value: 3, label: 'Mars' },    { value: 4, label: 'Avril' },
    { value: 5, label: 'Mai' },     { value: 6, label: 'Juin' },
    { value: 7, label: 'Juillet' }, { value: 8, label: 'Août' },
    { value: 9, label: 'Septembre' },{ value: 10, label: 'Octobre' },
    { value: 11, label: 'Novembre' },{ value: 12, label: 'Décembre' },
  ];

  years = Array.from({ length: 5 }, (_, i) => new Date().getFullYear() - i);

  initials(name: string): string {
    return name.split(' ').slice(0, 2).map(n => n[0]?.toUpperCase() ?? '').join('');
  }

  monthLabel(v: number): string {
    return this.months.find(m => m.value === v)?.label ?? '';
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
  }

  // ── Gestion dropdowns ────────────────────────────────────────
  toggleDropdown(name: string, e: Event) {
    e.stopPropagation();
    this.openDropdown.set(this.openDropdown() === name ? null : name);
  }

  selectMember(m: Member) {
    this.selectedMember.set(m);
    this.depositForm.patchValue({ member_id: m.id });
    this.openDropdown.set(null);
  }

  selectMonthVal(v: number) {
    this.selectedMonth.set(v);
    this.depositForm.patchValue({ contribution_month: v });
    this.openDropdown.set(null);
  }

  selectYearVal(v: number) {
    this.selectedYear.set(v);
    this.depositForm.patchValue({ contribution_year: v });
    this.openDropdown.set(null);
  }

  selectProject(p: Project | null) {
    this.selectedProject.set(p);
    this.expenseForm.patchValue({ project_id: p?.id ?? '' });
    this.openDropdown.set(null);
  }

  selectFamily(f: Family) {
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
    // Verrou : Dépôt et Dépense inaccessibles tant que la caisse n'est pas
    // initialisée.
    if (!this.balanceInitialized() && (tab === 'deposit' || tab === 'expense')) {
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
    const { family_id, total_amount, contribution_month, contribution_year } = this.familyForm.getRawValue();
    const body = { family_id, total_amount, contribution_month, contribution_year };

    this.api.post<FamilyContributionResponse>(`/families/${family_id}/contribution`, body).subscribe({
      next: (res) => {
        this.toast.success(res.message ?? 'Cotisation familiale enregistrée !');
        this.loading.set(false);
        this.router.navigate(['/treasury']);
      },
      error: (err) => {
        this.errorMessage.set(err?.error?.message ?? 'Une erreur est survenue.');
        this.loading.set(false);
      },
    });
  }

  submitDeposit() {
    if (this.depositForm.invalid) { this.depositForm.markAllAsTouched(); return; }
    this.loading.set(true);
    this.errorMessage.set('');
    const { member_id, amount, description, contribution_month, contribution_year } = this.depositForm.getRawValue();
    const body: Record<string, unknown> = { member_id, amount, contribution_month, contribution_year };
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
