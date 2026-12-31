import {Component, computed, inject, OnInit, signal} from '@angular/core';
import {Member, Project, TreasuryBalance, ContributionMode} from "../../shared/models";
import {AuthService} from "../../core/auth/auth.service";
import {ApiService} from "../../core/services/api.service";
import {catchError, forkJoin, of} from "rxjs";
import {NavbarComponent} from "../../shared/components/navbar/navbar.component";
import {FcfaPipe} from "../../shared/pipes/fcfa.pipe";
import {RouterLink} from "@angular/router";
import {BottomNavComponent} from "../../shared/components/bottom-nav/bottom-nav.component";
import {PushBannerComponent} from "../notifications/push-banner.component";

type MyMonthStatus = 'paid' | 'pending' | 'unpaid';

interface MyMonth {
  month: number;
  year: number;
  mode: ContributionMode;
  expected_amount: number | null;
  paid_amount: number | null;
  status: MyMonthStatus;
  paid_late: boolean;
  is_current: boolean;
}

interface MyMonthsResponse {
  category_name: string | null;
  months: MyMonth[];
}

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [
    NavbarComponent,
    FcfaPipe,
    RouterLink,
    BottomNavComponent,
    PushBannerComponent,
  ],
  templateUrl: './dashboard.component.html',
  styleUrl: './dashboard.component.scss'
})
export class DashboardComponent implements OnInit {
  auth    = inject(AuthService);
  private api = inject(ApiService);

  loading = signal(true);
  contribError = signal<string | null>(null);

  firstName = computed(() => {
    const name = this.auth.user()?.full_name;
    if (!name) return 'Membre';
    return name.split(' ').at(0) ?? 'Membre';
  });

  balance       = signal<number>(0);
  membersCount  = signal<number>(0);
  projectsCount = signal<number>(0);

  myMonths     = signal<MyMonth[]>([]);
  categoryName = signal<string | null>(null);

  currentMonthLabel = new Date().toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });

  currentMonth = computed(() => this.myMonths().find(m => m.is_current) ?? null);

  // ── Onglets cotisations ────────────────────────────────────
  contribTab = signal<'current' | 'all'>('current');

  // ── Filtre (onglet "Toutes") ───────────────────────────────
  activeFilter = signal<'all' | 'paid' | 'pending' | 'unpaid'>('all');

  filteredMonths = computed(() => {
    const f = this.activeFilter();
    if (f === 'all') return this.myMonths();
    return this.myMonths().filter(m => m.status === f);
  });

  contribStats = computed(() => {
    const all = this.myMonths();
    return {
      total:       all.length,
      paid:        all.filter(m => m.status === 'paid').length,
      pending:     all.filter(m => m.status === 'pending').length,
      unpaid:      all.filter(m => m.status === 'unpaid').length,
      totalAmount: all
        .filter(m => m.status === 'paid')
        .reduce((s, m) => s + (m.paid_amount ?? 0), 0),
    };
  });

  monthLabel(m: MyMonth): string {
    const l = new Date(m.year, m.month - 1)
      .toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
    return l;
  }

  monthInitial(m: MyMonth): string {
    return new Date(m.year, m.month - 1)
      .toLocaleDateString('fr-FR', { month: 'short' })
      .slice(0, 3).toUpperCase();
  }

  statusLabel(m: MyMonth): string {
    if (m.status === 'paid') return m.paid_late ? 'Payé en retard' : 'Validé';
    if (m.status === 'pending') return 'En attente';
    return 'Non cotisé';
  }

  statusKey(m: MyMonth): 'paid' | 'late' | 'pending' | 'unpaid' {
    if (m.status === 'paid') return m.paid_late ? 'late' : 'paid';
    return m.status;
  }

  amountToShow(m: MyMonth): number | null {
    if (m.status === 'paid') return m.paid_amount ?? m.expected_amount;
    return m.expected_amount;
  }

  today = new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });

  ngOnInit() {
    this.loadMyMonths();

    forkJoin({
      balance:  this.api.get<TreasuryBalance>('/treasury/balance').pipe(catchError(() => of(null as TreasuryBalance | null))),
      members:  this.api.get<Member[]>('/members').pipe(catchError(() => of([] as Member[]))),
      projects: this.api.get<Project[]>('/projects').pipe(catchError(() => of([] as Project[]))),
    }).subscribe(({ balance, members, projects }) => {
      this.balance.set(balance?.balance ?? 0);
      this.membersCount.set(members.length);
      this.projectsCount.set(projects.length);
      this.loading.set(false);
    });
  }

  loadMyMonths() {
    this.contribError.set(null);
    this.api.get<MyMonthsResponse>('/contributions/me/months')
      .pipe(catchError((err) => {
        const anyErr = err as { error?: { message?: string }; message?: string };
        this.contribError.set(anyErr?.error?.message ?? anyErr?.message ?? 'Impossible de charger les cotisations.');
        return of<MyMonthsResponse | null>(null);
      }))
      .subscribe(res => {
        if (!res) { this.myMonths.set([]); return; }
        const sorted = [...res.months].sort((a, b) =>
          b.year !== a.year ? b.year - a.year : b.month - a.month
        );
        this.myMonths.set(sorted);
        this.categoryName.set(res.category_name ?? null);
      });
  }

  trackMonth = (_: number, m: MyMonth) => `${m.year}-${m.month}`;
}
