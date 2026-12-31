import { ChangeDetectionStrategy, Component, computed, inject, OnInit, signal } from '@angular/core';
import { PushNotificationService } from '../../core/services/push-notification.service';

type Variant = 'enabled' | 'disabled' | 'blocked' | 'ios-install' | 'hidden';

@Component({
  selector: 'app-push-card',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @switch (variant()) {
      @case ('enabled') {
        <section class="push-card">
          <div class="push-card__head">
            <div class="push-card__icon push-card__icon--ok" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25">
                <polyline points="20 6 9 17 4 12"/>
              </svg>
            </div>
            <div class="push-card__text">
              <div class="push-card__title-row">
                <p class="push-card__title">Notifications</p>
                <span class="push-card__badge">Activées</span>
              </div>
              <p class="push-card__sub">{{ thisDevice() }} reçoit les alertes de l'association.</p>
            </div>
          </div>
          <button type="button" class="push-card__btn push-card__btn--ghost"
                  (click)="disable()" [disabled]="busy()">
            @if (busy()) { Désactivation… } @else { Désactiver sur {{ thisDeviceLower() }} }
          </button>
        </section>
      }
      @case ('disabled') {
        <section class="push-card">
          <div class="push-card__head">
            <div class="push-card__icon" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75">
                <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/>
                <path d="M13.73 21a2 2 0 0 1-3.46 0"/>
              </svg>
            </div>
            <div class="push-card__text">
              <p class="push-card__title">Notifications</p>
              <p class="push-card__sub">Activez-les pour recevoir les alertes sur {{ thisDeviceLower() }}.</p>
            </div>
          </div>
          <button type="button" class="push-card__btn push-card__btn--primary"
                  (click)="activate()" [disabled]="busy()">
            @if (busy()) { Activation… } @else { Activer }
          </button>
        </section>
      }
      @case ('blocked') {
        <section class="push-card push-card--amber">
          <div class="push-card__head">
            <div class="push-card__icon push-card__icon--amber" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <circle cx="12" cy="12" r="10"/>
                <line x1="12" y1="8" x2="12" y2="12"/>
                <line x1="12" y1="16" x2="12.01" y2="16"/>
              </svg>
            </div>
            <div class="push-card__text">
              <p class="push-card__title">Notifications bloquées</p>
              <p class="push-card__sub">
                Autorisez-les pour ce site dans les réglages de votre navigateur, puis revenez ici.
              </p>
            </div>
          </div>
        </section>
      }
      @case ('ios-install') {
        <section class="push-card push-card--amber">
          <div class="push-card__head">
            <div class="push-card__icon push-card__icon--amber" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M12 16V4"/>
                <polyline points="7 9 12 4 17 9"/>
                <path d="M20 20H4"/>
              </svg>
            </div>
            <div class="push-card__text">
              <p class="push-card__title">Installez d'abord l'application</p>
              <p class="push-card__sub">
                Dans Safari, touchez Partager, puis « Sur l'écran d'accueil ».
                Ouvrez ensuite Fii Misside depuis son icône.
              </p>
            </div>
          </div>
        </section>
      }
    }
  `,
  styles: [`
    :host { display: block; }

    .push-card {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
      padding: 0.875rem 1rem;
      background: #ffffff;
      border: 1px solid rgba(35,112,68,0.15);
      border-radius: 14px;
      margin: 0 0 1rem;
      box-shadow: 0 4px 12px rgba(13,26,16,0.04);

      &--amber {
        border-color: rgba(138,101,8,0.25);
        background: #fdf6e3;
      }
    }

    .push-card__head {
      display: flex;
      align-items: flex-start;
      gap: 0.75rem;
    }

    .push-card__icon {
      width: 36px; height: 36px;
      flex-shrink: 0;
      border-radius: 10px;
      background: rgba(35,112,68,0.1);
      color: #237044;
      display: flex; align-items: center; justify-content: center;

      &--ok {
        background: #237044;
        color: #fff;
      }
      &--amber {
        background: rgba(138,101,8,0.12);
        color: #8a6508;
      }
    }

    .push-card__text { flex: 1; min-width: 0; }

    .push-card__title-row {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      flex-wrap: wrap;
    }

    .push-card__title {
      font-family: 'Plus Jakarta Sans', sans-serif;
      font-size: 0.9375rem;
      font-weight: 700;
      color: #0d1a10;
      margin: 0 0 0.25rem;
      line-height: 1.3;
    }

    .push-card__badge {
      font-family: 'Plus Jakarta Sans', sans-serif;
      font-size: 0.6875rem;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      padding: 3px 8px;
      border-radius: 999px;
      background: rgba(35,112,68,0.12);
      color: #237044;
      margin-bottom: 0.25rem;
    }

    .push-card__sub {
      font-size: 0.8125rem;
      color: #56675a;
      margin: 0;
      line-height: 1.45;
    }

    .push-card__btn {
      min-height: 44px;
      padding: 0 1rem;
      font-family: 'Plus Jakarta Sans', sans-serif;
      font-size: 0.875rem;
      font-weight: 600;
      border-radius: 10px;
      border: 1.5px solid transparent;
      cursor: pointer;
      transition: background 0.15s, color 0.15s, border-color 0.15s;

      &:disabled { opacity: 0.6; cursor: not-allowed; }

      &--primary {
        background: #237044;
        color: #fff;
        &:hover:not(:disabled) { background: #164e2f; }
      }

      &--ghost {
        background: transparent;
        color: #237044;
        border-color: rgba(35,112,68,0.3);
        &:hover:not(:disabled) { background: rgba(35,112,68,0.06); }
      }
    }
  `],
})
export class PushCardComponent implements OnInit {
  push = inject(PushNotificationService);
  busy = signal(false);

  readonly isTouchDevice = signal<boolean>(this.detectTouch());

  readonly thisDevice = computed(() =>
    this.isTouchDevice() ? 'Ce téléphone' : 'Cet appareil',
  );
  readonly thisDeviceLower = computed(() =>
    this.isTouchDevice() ? 'ce téléphone' : 'cet appareil',
  );

  readonly variant = computed<Variant>(() => {
    if (!this.push.shouldShowAnyUi()) return 'hidden';
    if (this.push.isIos() && !this.push.isIosStandalone()) return 'ios-install';
    if (this.push.permission() === 'denied') return 'blocked';
    const st = this.push.localState();
    // "Activées" exige l'état local ET la permission navigateur. Sans l'une
    // des deux, l'abonnement n'est plus effectif : on affiche "désactivé".
    if (st?.kind === 'enabled' && this.push.permission() === 'granted') return 'enabled';
    return 'disabled';
  });

  ngOnInit() {
    this.push.init().subscribe({ error: () => {} });
  }

  async activate() {
    if (this.busy()) return;
    this.busy.set(true);
    try { await this.push.enable(); } finally { this.busy.set(false); }
  }

  async disable() {
    if (this.busy()) return;
    this.busy.set(true);
    try { await this.push.disable(); } finally { this.busy.set(false); }
  }

  private detectTouch(): boolean {
    if (typeof window === 'undefined') return false;
    const w = window as any;
    if (w.matchMedia?.('(hover: none) and (pointer: coarse)').matches) return true;
    return (navigator as any).maxTouchPoints > 1;
  }
}
