import { Injectable, computed, inject, signal } from '@angular/core';
import { SwPush } from '@angular/service-worker';
import { Observable, catchError, firstValueFrom, map, of } from 'rxjs';
import { ApiService } from './api.service';
import { AuthService } from '../auth/auth.service';

export type PushPermission = 'default' | 'granted' | 'denied' | 'unsupported';

/** État stocké par membre : "activé" | "désactivé" | "plus tard"(+ timestamp). */
export type PushLocalState =
  | { kind: 'enabled'; endpoint: string | null }
  | { kind: 'disabled' }
  | { kind: 'later'; until: number }
  | null;

interface PublicKeyResponse {
  public_key: string;
  enabled: boolean;
}

const LATER_DAYS = 30;
const LATER_MS = LATER_DAYS * 24 * 60 * 60 * 1000;
const STORAGE_PREFIX = 'push_pref_';

@Injectable({ providedIn: 'root' })
export class PushNotificationService {
  private readonly swPush = inject(SwPush);
  private readonly api   = inject(ApiService);
  private readonly auth  = inject(AuthService);

  /** Clé publique VAPID + flag enabled côté serveur. */
  private _serverEnabled = signal<boolean | null>(null);
  private _publicKey     = signal<string | null>(null);

  /** État local (ce membre, ce device). */
  private _localState = signal<PushLocalState>(null);

  readonly serverEnabled = this._serverEnabled.asReadonly();
  readonly localState    = this._localState.asReadonly();

  /**
   * Browser/device supporte Service Worker + Push + le SwPush d'Angular
   * est effectivement actif (ngsw enregistré).
   */
  readonly browserSupportsPush = signal<boolean>(this.detectSupport());

  /**
   * Autorisation Notification du navigateur.
   */
  readonly permission = signal<PushPermission>(this.readPermission());

  /** iPhone/iPad en dehors de l'application installée (Safari onglet). */
  readonly isIosStandalone = signal<boolean>(this.detectIosStandalone());
  readonly isIos           = signal<boolean>(this.detectIos());

  /**
   * Faut-il afficher quoi que ce soit ? Non si le serveur a enabled=false,
   * non si SwPush désactivé, non si pas de support — SAUF iPhone (Safari)
   * où on affiche quand même la consigne d'installation.
   */
  readonly shouldShowAnyUi = computed(() => {
    if (this.isIos() && !this.isIosStandalone()) return true;
    if (this._serverEnabled() === false) return false;
    if (!this.swPush.isEnabled) return false;
    if (!this.browserSupportsPush()) return false;
    return true;
  });

  /** À afficher sur le dashboard (bandeau "Activer"/"Plus tard"). */
  readonly shouldShowHomeBanner = computed(() => {
    if (!this.shouldShowAnyUi()) return false;
    if (this.isIos() && !this.isIosStandalone()) return false;
    if (this.permission() === 'denied') return false;
    const st = this._localState();
    if (st?.kind === 'enabled')  return false;
    if (st?.kind === 'disabled') return false;
    if (st?.kind === 'later' && st.until > Date.now()) return false;
    return true;
  });

  // ── Init ───────────────────────────────────────────────────────────────

  /**
   * Charge la clé publique et l'état local du membre connecté.
   * Sans effet si pas d'utilisateur connecté.
   */
  init(): Observable<void> {
    this.refreshPermission();
    this.loadLocalStateForCurrentUser();

    if (!this.auth.isAuthenticated()) return of(void 0);

    return this.api.get<PublicKeyResponse>('/notifications/push/public-key').pipe(
      map(res => {
        this._serverEnabled.set(!!res.enabled);
        this._publicKey.set(res.public_key ?? null);
      }),
      catchError(() => {
        // Erreur réseau / serveur : ne pas afficher l'UI, mais ne pas crasher.
        this._serverEnabled.set(false);
        return of(void 0);
      }),
    );
  }

  /**
   * Rafraîchit l'état de permission actuel du navigateur.
   */
  refreshPermission(): void {
    this.permission.set(this.readPermission());
  }

  // ── Réabonnement silencieux ────────────────────────────────────────────

  /**
   * À appeler après login / au démarrage. Réabonne SANS prompt uniquement si
   * - ce membre avait activé sur ce device,
   * - la permission est "granted",
   * - et le support est bien là.
   */
  async resubscribeIfNeeded(): Promise<void> {
    if (!this.auth.isAuthenticated()) return;

    const st = this.readLocalState(this.auth.user()?.id ?? null);
    this._localState.set(st);
    if (st?.kind !== 'enabled') return;

    this.refreshPermission();
    if (this.permission() !== 'granted') return;
    if (!this.swPush.isEnabled) return;
    if (!this.browserSupportsPush()) return;

    // S'assurer d'avoir la clé publique.
    if (!this._publicKey()) {
      try {
        const res = await firstValueFrom(
          this.api.get<PublicKeyResponse>('/notifications/push/public-key')
        );
        this._serverEnabled.set(!!res.enabled);
        this._publicKey.set(res.public_key ?? null);
        if (!res.enabled) return;
      } catch {
        return;
      }
    }

    const key = this._publicKey();
    if (!key) return;

    try {
      const sub = await this.swPush.requestSubscription({ serverPublicKey: key });
      await firstValueFrom(this.api.post('/notifications/push/subscriptions', this.subToBody(sub)));
      this.saveLocalState({ kind: 'enabled', endpoint: sub.endpoint });
    } catch {
      /* silencieux : on ne force pas de prompt */
    }
  }

  // ── Actions utilisateur ────────────────────────────────────────────────

  /**
   * Clic utilisateur "Activer". Déclenche la demande d'autorisation du navigateur.
   * Renvoie true si on a effectivement activé.
   */
  async enable(): Promise<boolean> {
    if (!this.auth.isAuthenticated()) return false;
    if (!this.swPush.isEnabled) return false;
    if (!this.browserSupportsPush()) return false;

    // S'assurer d'avoir la clé publique à jour.
    if (!this._publicKey()) {
      try {
        const res = await firstValueFrom(
          this.api.get<PublicKeyResponse>('/notifications/push/public-key')
        );
        this._serverEnabled.set(!!res.enabled);
        this._publicKey.set(res.public_key ?? null);
      } catch {
        return false;
      }
    }
    const key = this._publicKey();
    if (!key) return false;

    try {
      const sub = await this.swPush.requestSubscription({ serverPublicKey: key });
      await firstValueFrom(this.api.post('/notifications/push/subscriptions', this.subToBody(sub)));
      this.saveLocalState({ kind: 'enabled', endpoint: sub.endpoint });
      this.refreshPermission();
      return true;
    } catch {
      this.refreshPermission();
      return false;
    }
  }

  /**
   * Clic "Plus tard". Masque le bandeau d'accueil pendant 30 jours.
   */
  snoozeHomeBanner(): void {
    this.saveLocalState({ kind: 'later', until: Date.now() + LATER_MS });
  }

  /**
   * Clic "Désactiver sur ce téléphone" (depuis profil).
   */
  async disable(): Promise<void> {
    const st = this._localState();
    const endpoint = st?.kind === 'enabled' ? st.endpoint : null;

    try {
      if (endpoint) {
        await firstValueFrom(
          this.api.deleteVoid('/notifications/push/subscriptions', { endpoint })
        );
      }
    } catch { /* on continue */ }

    try {
      await this.swPush.unsubscribe();
    } catch { /* on continue */ }

    this.saveLocalState({ kind: 'disabled' });
  }

  /**
   * À appeler AVANT clearSession lors du logout. Se débrouille pour que la
   * requête parte avec le token encore valide, puis unsubscribe local.
   * N'émet jamais d'erreur : le logout ne doit JAMAIS être bloqué.
   */
  async unsubscribeForLogout(): Promise<void> {
    // Lire l'endpoint courant : d'abord notre local, sinon l'abonnement SwPush.
    let endpoint: string | null = null;
    const st = this._localState();
    if (st?.kind === 'enabled') endpoint = st.endpoint;

    if (!endpoint && this.swPush.isEnabled) {
      try {
        const sub = await firstValueFrom(this.swPush.subscription);
        endpoint = sub?.endpoint ?? null;
      } catch { /* ignore */ }
    }

    if (endpoint) {
      try {
        await firstValueFrom(
          this.api.deleteVoid('/notifications/push/subscriptions', { endpoint })
        );
      } catch { /* ignore : ne jamais bloquer le logout */ }
    }

    if (this.swPush.isEnabled) {
      try { await this.swPush.unsubscribe(); } catch { /* ignore */ }
    }
  }

  // ── Stockage local par membre ──────────────────────────────────────────

  private storageKey(memberId: string | null): string | null {
    if (!memberId) return null;
    return `${STORAGE_PREFIX}${memberId}`;
  }

  private loadLocalStateForCurrentUser(): void {
    const id = this.auth.user()?.id ?? null;
    this._localState.set(this.readLocalState(id));
  }

  private readLocalState(memberId: string | null): PushLocalState {
    const key = this.storageKey(memberId);
    if (!key) return null;
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return null;
      return JSON.parse(raw) as PushLocalState;
    } catch {
      return null;
    }
  }

  private saveLocalState(state: PushLocalState): void {
    const key = this.storageKey(this.auth.user()?.id ?? null);
    if (!key) return;
    try {
      if (state === null) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify(state));
    } catch { /* ignore quotas */ }
    this._localState.set(state);
  }

  // ── Helpers ────────────────────────────────────────────────────────────

  private subToBody(sub: PushSubscription): {
    endpoint: string;
    keys: { p256dh: string; auth: string };
  } {
    const json = sub.toJSON();
    const keys = (json.keys ?? {}) as { p256dh?: string; auth?: string };
    return {
      endpoint: sub.endpoint,
      keys: {
        p256dh: keys.p256dh ?? '',
        auth:   keys.auth   ?? '',
      },
    };
  }

  private readPermission(): PushPermission {
    if (typeof Notification === 'undefined') return 'unsupported';
    const p = Notification.permission;
    if (p === 'granted' || p === 'denied' || p === 'default') return p;
    return 'default';
  }

  private detectSupport(): boolean {
    if (typeof window === 'undefined') return false;
    return 'serviceWorker' in navigator
      && 'PushManager' in window
      && typeof Notification !== 'undefined';
  }

  private detectIos(): boolean {
    if (typeof navigator === 'undefined') return false;
    const ua = navigator.userAgent || '';
    // iPhone / iPad classiques + iPad en mode desktop (Mac avec touch).
    const iPadLike = /iPad|iPhone|iPod/.test(ua)
      || (ua.includes('Macintosh') && (navigator as any).maxTouchPoints > 1);
    return iPadLike;
  }

  private detectIosStandalone(): boolean {
    if (!this.detectIos()) return false;
    if (typeof window === 'undefined') return false;
    const w = window as any;
    if (w.navigator?.standalone === true) return true;
    try {
      return window.matchMedia('(display-mode: standalone)').matches;
    } catch {
      return false;
    }
  }
}
