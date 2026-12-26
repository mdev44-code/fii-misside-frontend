import {Component, computed, inject, OnInit, signal} from '@angular/core';
import {ApiService} from "../../../core/services/api.service";
import {AuthService} from "../../../core/auth/auth.service";
import {Transaction, TreasuryBalance, TreasurySummary} from "../../../shared/models";
import {catchError, of} from "rxjs";
import {CommonModule} from "@angular/common";
import {RouterLink} from "@angular/router";
import {NavbarComponent} from "../../../shared/components/navbar/navbar.component";
import {BottomNavComponent} from "../../../shared/components/bottom-nav/bottom-nav.component";
import {FcfaPipe} from "../../../shared/pipes/fcfa.pipe";

interface TransactionPage {
  transactions: Transaction[];
  total: number;
  page: number;
  per_page: number;
  total_pages: number;
}

@Component({
  selector: 'app-treasury-overview',
  standalone: true,
  imports: [CommonModule, RouterLink, NavbarComponent, BottomNavComponent, FcfaPipe],
  templateUrl: './treasury-overview.component.html',
  styleUrl: './treasury-overview.component.scss'
})
export class TreasuryOverviewComponent implements OnInit {
  private api = inject(ApiService);
  auth        = inject(AuthService);

  loadingBalance = signal(true);
  loadingTx      = signal(true);
  loadingSummary = signal(true);
  balanceError   = signal(false);

  balance      = signal<TreasuryBalance | null>(null);
  summary      = signal<TreasurySummary | null>(null);
  transactions = signal<Transaction[]>([]);
  totalPages   = signal(1);
  currentPage  = signal(1);
  totalTx      = signal(0);

  // Affiche le bouton « Initialiser » uniquement si le solde a été chargé
  // avec succès et que la caisse n'est pas encore initialisée.
  canShowInit = computed(() =>
    !this.loadingBalance() && !this.balanceError() && !this.balance()?.initialized_at
  );

  // Les actions Dépôt et Dépense ne sont visibles qu'une fois le solde chargé
  // avec succès ET la caisse initialisée.
  canShowActions = computed(() =>
    !this.loadingBalance() && !this.balanceError() && !!this.balance()?.initialized_at
  );

  // Pour les membres non trésoriers : affiche un message tant que la caisse
  // n'est pas initialisée (après chargement réussi du solde).
  showNotInitializedNotice = computed(() =>
    !this.loadingBalance() && !this.balanceError() && !this.balance()?.initialized_at
  );

  // Filtre actif : all | deposit | expense
  activeFilter = signal<'all' | 'deposit' | 'expense'>('all');

  // Libellé du mois en cours (ex. "Décembre") d'après le résumé serveur.
  summaryMonthLabel = computed(() => {
    const s = this.summary();
    if (!s) return '';
    const label = new Date(s.year, s.month - 1, 1)
      .toLocaleDateString('fr-FR', { month: 'long' });
    return label.charAt(0).toUpperCase() + label.slice(1);
  });

  ngOnInit() {
    this.loadBalance();
    this.loadSummary();
    this.loadTransactions();
  }

  setFilter(f: 'all' | 'deposit' | 'expense') {
    this.activeFilter.set(f);
    this.currentPage.set(1);
    this.loadTransactions();
  }

  goToPage(page: number) {
    this.currentPage.set(page);
    this.loadTransactions();
  }

  typeLabel(type: string): string {
    const map: Record<string, string> = {
      deposit: 'Cotisation', expense: 'Dépense', adjustment: 'Ajustement',
    };
    return map[type] ?? type;
  }

  formatDate(iso: string): string {
    return new Date(iso).toLocaleDateString('fr-FR', {
      day: 'numeric', month: 'short', year: 'numeric',
    });
  }

  formatTime(iso: string): string {
    return new Date(iso).toLocaleTimeString('fr-FR', {
      hour: '2-digit', minute: '2-digit',
    });
  }

  private loadBalance() {
    this.balanceError.set(false);
    this.api.get<TreasuryBalance>('/treasury/balance')
      .pipe(catchError(() => {
        this.balanceError.set(true);
        return of(null as TreasuryBalance | null);
      }))
      .subscribe(b => { this.balance.set(b); this.loadingBalance.set(false); });
  }

  private loadSummary() {
    this.api.get<TreasurySummary>('/treasury/summary')
      .pipe(catchError(() => of(null as TreasurySummary | null)))
      .subscribe(s => { this.summary.set(s); this.loadingSummary.set(false); });
  }

  private loadTransactions() {
    this.loadingTx.set(true);
    const params: Record<string, string | number> = {
      page: this.currentPage(),
      per_page: 15,
    };
    if (this.activeFilter() !== 'all') params['type'] = this.activeFilter();

    this.api.get<TransactionPage>('/treasury/transactions', params)
      .pipe(catchError(() => of(null as TransactionPage | null)))
      .subscribe(res => {
        this.transactions.set(res?.transactions ?? []);
        this.totalPages.set(res?.total_pages ?? 1);
        this.totalTx.set(res?.total ?? 0);
        this.loadingTx.set(false);
      });
  }

  get pages(): number[] {
    return Array.from({ length: this.totalPages() }, (_, i) => i + 1);
  }
}
