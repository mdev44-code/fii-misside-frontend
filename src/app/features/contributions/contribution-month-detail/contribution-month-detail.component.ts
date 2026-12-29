import {Component, computed, inject, OnInit, signal} from '@angular/core';
import {ApiService} from "../../../core/services/api.service";
import {AuthService} from "../../../core/auth/auth.service";
import {catchError, of} from "rxjs";
import {BottomNavComponent} from "../../../shared/components/bottom-nav/bottom-nav.component";
import {FcfaPipe} from "../../../shared/pipes/fcfa.pipe";
import {NavbarComponent} from "../../../shared/components/navbar/navbar.component";
import {ActivatedRoute, RouterLink} from "@angular/router";
import {ContributionMode} from "../../../shared/models";

type MemberStatus = 'paid' | 'pending' | 'unpaid';

interface MonthMember {
  member_id: string;
  full_name: string;
  phone_number: string;
  category_id: string | null;
  category_name: string | null;
  expected_amount: number | null;
  paid_amount: number | null;
  status: MemberStatus;
  paid_late: boolean;
  confirmed_at: string | null;
}

interface MonthDetail {
  month: number;
  year: number;
  mode: ContributionMode;
  is_current: boolean;
  members: MonthMember[];
  paid_count: number;
  total_count: number;
  collected: number;
  expected: number | null;
}

type Filter = 'all' | 'paid' | 'pending' | 'unpaid';

@Component({
  selector: 'app-contribution-month-detail',
  standalone: true,
  imports: [
    BottomNavComponent,
    FcfaPipe,
    NavbarComponent,
    RouterLink,
  ],
  templateUrl: './contribution-month-detail.component.html',
  styleUrl: './contribution-month-detail.component.scss'
})
export class ContributionMonthDetailComponent implements OnInit {
  private api   = inject(ApiService);
  private route = inject(ActivatedRoute);
  auth          = inject(AuthService);

  loading = signal(true);
  error   = signal<string | null>(null);

  detail  = signal<MonthDetail | null>(null);

  year  = signal<number>(new Date().getFullYear());
  month = signal<number>(new Date().getMonth() + 1);

  activeFilter = signal<Filter>('all');

  // Compteurs par statut
  counts = computed(() => {
    const d = this.detail();
    if (!d) return { all: 0, paid: 0, pending: 0, unpaid: 0 };
    return {
      all:     d.members.length,
      paid:    d.members.filter(m => m.status === 'paid').length,
      pending: d.members.filter(m => m.status === 'pending').length,
      unpaid:  d.members.filter(m => m.status === 'unpaid').length,
    };
  });

  filteredMembers = computed(() => {
    const d = this.detail();
    if (!d) return [];
    const f = this.activeFilter();
    if (f === 'all') return d.members;
    return d.members.filter(m => m.status === f);
  });

  progressPercent = computed(() => {
    const d = this.detail();
    if (!d || d.total_count === 0) return 0;
    return Math.round((d.paid_count / d.total_count) * 100);
  });

  monthLabel = computed(() => {
    const d = this.detail();
    const y = d?.year ?? this.year();
    const m = d?.month ?? this.month();
    const lbl = new Date(y, m - 1, 1).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
    return lbl.charAt(0).toUpperCase() + lbl.slice(1);
  });

  isCurrent = computed(() => this.detail()?.is_current ?? false);

  ngOnInit() {
    this.route.paramMap.subscribe(params => {
      const y = Number(params.get('year'));
      const m = Number(params.get('month'));
      if (!Number.isFinite(y) || !Number.isFinite(m) || m < 1 || m > 12) {
        this.error.set('Mois invalide.');
        this.loading.set(false);
        return;
      }
      this.year.set(y);
      this.month.set(m);
      this.activeFilter.set('all');
      this.load();
    });
  }

  load() {
    this.loading.set(true);
    this.error.set(null);
    this.api.get<MonthDetail>(`/contributions/months/${this.year()}/${this.month()}`)
      .pipe(catchError((err) => {
        this.error.set(this.extractErrorMessage(err));
        return of<MonthDetail | null>(null);
      }))
      .subscribe(d => {
        this.detail.set(d);
        this.loading.set(false);
      });
  }

  private extractErrorMessage(err: unknown): string {
    const anyErr = err as { error?: { message?: string }; message?: string };
    return anyErr?.error?.message ?? anyErr?.message ?? 'Impossible de charger ce mois.';
  }

  initials(name: string): string {
    return name.split(' ').slice(0, 2).map(n => n[0]?.toUpperCase() ?? '').join('');
  }

  statusLabel(m: MonthMember): string {
    if (m.status === 'paid') return m.paid_late ? 'Payé en retard' : 'Validé';
    if (m.status === 'pending') return 'En attente';
    return 'Non cotisé';
  }

  statusKey(m: MonthMember): 'paid' | 'late' | 'pending' | 'unpaid' {
    if (m.status === 'paid') return m.paid_late ? 'late' : 'paid';
    return m.status;
  }

  categoryLabel(m: MonthMember, mode: ContributionMode): string {
    if (mode !== 'fixed') return '';
    return m.category_name ?? 'Sans catégorie';
  }

  showAClasser(m: MonthMember, mode: ContributionMode): boolean {
    return mode === 'fixed' && m.category_id === null && m.status !== 'paid';
  }

  amountToShow(m: MonthMember): number | null {
    // Payé : montant payé si connu, sinon montant attendu ; sinon attendu.
    if (m.status === 'paid') return m.paid_amount ?? m.expected_amount;
    return m.expected_amount;
  }

  trackMember = (_: number, m: MonthMember) => m.member_id;
}
