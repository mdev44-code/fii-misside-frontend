import {Component, computed, inject, OnInit, signal} from '@angular/core';
import {ApiService} from "../../../core/services/api.service";
import {AuthService} from "../../../core/auth/auth.service";
import {TreasuryBalance, TreasurySummary} from "../../../shared/models";
import {catchError, of} from "rxjs";
import {CommonModule} from "@angular/common";
import {RouterLink} from "@angular/router";
import {NavbarComponent} from "../../../shared/components/navbar/navbar.component";
import {BottomNavComponent} from "../../../shared/components/bottom-nav/bottom-nav.component";
import {FcfaPipe} from "../../../shared/pipes/fcfa.pipe";
import {
  TreasuryHistoryComponent,
} from "../components/treasury-history/treasury-history.component";

@Component({
  selector: 'app-treasury-overview',
  standalone: true,
  imports: [
    CommonModule, RouterLink, NavbarComponent, BottomNavComponent,
    FcfaPipe, TreasuryHistoryComponent,
  ],
  templateUrl: './treasury-overview.component.html',
  styleUrl: './treasury-overview.component.scss'
})
export class TreasuryOverviewComponent implements OnInit {
  private api = inject(ApiService);
  auth        = inject(AuthService);

  loadingBalance = signal(true);
  loadingSummary = signal(true);
  balanceError   = signal(false);

  balance      = signal<TreasuryBalance | null>(null);
  summary      = signal<TreasurySummary | null>(null);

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
}
