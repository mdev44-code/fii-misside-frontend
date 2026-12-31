import { ChangeDetectionStrategy, Component, inject, OnInit, signal } from '@angular/core';
import { PushNotificationService } from '../../core/services/push-notification.service';

@Component({
  selector: 'app-push-banner',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (push.shouldShowHomeBanner()) {
      <section class="push-banner" role="region" aria-label="Notifications">
        <div class="push-banner__icon" aria-hidden="true">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75">
            <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/>
            <path d="M13.73 21a2 2 0 0 1-3.46 0"/>
          </svg>
        </div>
        <div class="push-banner__text">
          <p class="push-banner__title">Recevoir les notifications</p>
          <p class="push-banner__sub">Soyez prévenu des cotisations, des dépenses et du rappel mensuel.</p>
        </div>
        <div class="push-banner__actions">
          <button type="button" class="btn btn--primary" (click)="activate()" [disabled]="busy()">
            @if (busy()) { Activation… } @else { Activer }
          </button>
          <button type="button" class="btn btn--ghost" (click)="later()" [disabled]="busy()">
            Plus tard
          </button>
        </div>
      </section>
    }
  `,
  styles: [`
    :host { display: block; }

    .push-banner {
      display: flex;
      align-items: flex-start;
      gap: 0.875rem;
      padding: 0.875rem 1rem;
      margin: 0.75rem 0 1rem;
      background: #ffffff;
      border: 1px solid rgba(35,112,68,0.15);
      border-left: 4px solid #237044;
      border-radius: 14px;
      box-shadow: 0 4px 12px rgba(13,26,16,0.04);
    }

    .push-banner__icon {
      width: 36px; height: 36px;
      flex-shrink: 0;
      border-radius: 10px;
      background: rgba(35,112,68,0.1);
      color: #237044;
      display: flex; align-items: center; justify-content: center;
    }

    .push-banner__text { flex: 1; min-width: 0; }

    .push-banner__title {
      font-family: 'Plus Jakarta Sans', sans-serif;
      font-size: 0.9375rem;
      font-weight: 700;
      color: #0d1a10;
      margin: 0 0 0.25rem;
      line-height: 1.3;
    }

    .push-banner__sub {
      font-size: 0.8125rem;
      color: #56675a;
      margin: 0;
      line-height: 1.45;
    }

    .push-banner__actions {
      display: flex;
      gap: 0.5rem;
      flex-shrink: 0;
      flex-wrap: wrap;
    }

    .btn {
      min-height: 44px;
      padding: 0 1rem;
      font-family: 'Plus Jakarta Sans', sans-serif;
      font-size: 0.875rem;
      font-weight: 600;
      border-radius: 10px;
      cursor: pointer;
      border: 1.5px solid transparent;
      transition: background 0.15s, color 0.15s, border-color 0.15s;
    }

    .btn:disabled { opacity: 0.6; cursor: not-allowed; }

    .btn--primary {
      background: #237044;
      color: #fff;
      &:hover:not(:disabled) { background: #164e2f; }
    }

    .btn--ghost {
      background: transparent;
      color: #237044;
      border-color: rgba(35,112,68,0.3);
      &:hover:not(:disabled) { background: rgba(35,112,68,0.06); }
    }

    @media (max-width: 480px) {
      .push-banner {
        flex-wrap: wrap;
      }
      .push-banner__actions {
        width: 100%;
        margin-top: 0.25rem;
      }
      .btn { flex: 1; min-width: 0; }
    }
  `],
})
export class PushBannerComponent implements OnInit {
  push = inject(PushNotificationService);
  busy = signal(false);

  ngOnInit() {
    this.push.init().subscribe({ error: () => {} });
  }

  async activate() {
    if (this.busy()) return;
    this.busy.set(true);
    try { await this.push.enable(); } finally { this.busy.set(false); }
  }

  later() {
    this.push.snoozeHomeBanner();
  }
}
