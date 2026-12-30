import {Component, computed, inject, OnInit, signal} from '@angular/core';
import {ApiService} from "../../../core/services/api.service";
import {AuthService} from "../../../core/auth/auth.service";
import {catchError, forkJoin, of} from "rxjs";
import {BottomNavComponent} from "../../../shared/components/bottom-nav/bottom-nav.component";
import {FcfaPipe} from "../../../shared/pipes/fcfa.pipe";
import {NavbarComponent} from "../../../shared/components/navbar/navbar.component";
import {RouterLink} from "@angular/router";
import {ContributionMode} from "../../../shared/models";

interface MonthEntry {
  month: number;
  year: number;
  paid_count: number;
  total_count: number;
  collected: number;
  expected: number | null;
  is_current: boolean;
}

interface MonthsResponse {
  months: MonthEntry[];
}

interface UnclassifiedMember {
  member_id: string;
  full_name: string;
  phone_number: string;
}

interface UnclassifiedResponse {
  members: UnclassifiedMember[];
}

interface SettingsResponse {
  contribution_mode: ContributionMode;
  [key: string]: unknown;
}

@Component({
  selector: 'app-contribution-status',
  standalone: true,
  imports: [
    BottomNavComponent,
    FcfaPipe,
    NavbarComponent,
    RouterLink,
  ],
  templateUrl: './contribution-status.component.html',
  styleUrl: './contribution-status.component.scss'
})
export class ContributionStatusComponent implements OnInit {
  private api = inject(ApiService);
  auth        = inject(AuthService);

  loading = signal(true);
  error   = signal<string | null>(null);

  months          = signal<MonthEntry[]>([]);
  mode            = signal<ContributionMode | null>(null);
  unclassifiedCount = signal(0);

  currentMonth = computed(() => this.months().find(m => m.is_current) ?? null);
  pastMonths   = computed(() => this.months().filter(m => !m.is_current));

  ngOnInit() {
    this.load();
  }

  load() {
    this.loading.set(true);
    this.error.set(null);

    forkJoin({
      list: this.api.get<MonthsResponse>('/contributions/months').pipe(
        catchError((err) => {
          this.error.set(this.extractErrorMessage(err));
          return of<MonthsResponse | null>(null);
        })
      ),
      settings: this.api.get<SettingsResponse>('/contributions/settings').pipe(
        catchError(() => of<SettingsResponse | null>(null))
      ),
      unclassified: this.api.get<UnclassifiedResponse>('/contributions/unclassified').pipe(
        catchError(() => of<UnclassifiedResponse | null>(null))
      ),
    }).subscribe(({ list, settings, unclassified }) => {
      if (list) {
        const sorted = [...list.months].sort((a, b) =>
          b.year !== a.year ? b.year - a.year : b.month - a.month
        );
        this.months.set(sorted);
      }
      this.mode.set(settings?.contribution_mode ?? null);
      this.unclassifiedCount.set(unclassified?.members?.length ?? 0);
      this.loading.set(false);
    });
  }

  private extractErrorMessage(err: unknown): string {
    const anyErr = err as { error?: { message?: string }; message?: string };
    return anyErr?.error?.message ?? anyErr?.message ?? 'Impossible de charger les cotisations.';
  }

  monthLabel(m: MonthEntry): string {
    const label = new Date(m.year, m.month - 1, 1)
      .toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
    return label.charAt(0).toUpperCase() + label.slice(1);
  }

  monthShort(m: MonthEntry): string {
    const label = new Date(m.year, m.month - 1, 1)
      .toLocaleDateString('fr-FR', { month: 'long' });
    return label.charAt(0).toUpperCase() + label.slice(1);
  }

  progressPercent(m: MonthEntry): number {
    if (m.total_count === 0) return 0;
    return Math.round((m.paid_count / m.total_count) * 100);
  }

  unpaidCount(m: MonthEntry): number {
    return Math.max(0, m.total_count - m.paid_count);
  }

  pendingCount(m: MonthEntry): number {
    // Mois en cours : "en attente" = total - validés
    return this.unpaidCount(m);
  }

  linkFor(m: MonthEntry): string[] {
    return ['/contributions/status', String(m.year), String(m.month)];
  }
}
