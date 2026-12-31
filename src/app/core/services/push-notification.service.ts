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

/**
 * Race une promesse contre un délai. Si le délai expire, renvoie `fallback`
 * (sans jeter) pour que l'appelant puisse poursuivre.
 */
export function withTimeout<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise<T>(resolve => {
    let done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      resolve(fallback);
    }, ms);
    p.then(
      v => { if (done) return; done = true; clearTimeout(timer); resolve(v); },
      () => { if (done) return; done = true; clearTimeout(timer); resolve(fallback); },
    );
  });
}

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
   * Faut-il afficher quoi que ce soit ? Seulement si le serveur a
   * explicitement enabled=true, que SwPush est actif et que le navigateur
   * supporte le push — SAUF iPhone (Safari) hors app installée, où on
   * affiche la consigne d'installation même sans l'une de ces conditions.
   * Serveur non interrogé (null) : on n'affiche rien.
   */
  readonly shouldShowAnyUi = computed(() => {
    if (this.isIos() && !this.isIosStandalone()) return true;
    if (this._serverEnabled() !== true) return false;
    if (!this.swPush.isEnabled) return false;
    if (!this.browserSupportsPush()) return false;
    return true;
  });

  /**
   * À afficher sur le dashboard (bandeau "Activer"/"Plus tard"). Un état
   * local "enabled" ne bloque le bandeau que si la permission navigateur
   * est bien "granted" : sinon, l'abonnement n'est plus effectif et le
   * bandeau peut réapparaître pour réactiver.
   */
  readonly shouldShowHomeBanner = computed(() => {
    if (!this.shouldShowAnyUi()) return false;
    if (this.isIos() && !this.isIosStandalone()) return false;
    if (this.permission() === 'denied') return false;
    const st = this._localState();
    if (st?.kind === 'enabled' && this.permission() === 'granted') return false;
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
   * requête DELETE parte avec le token encore valide, puis unsubscribe local.
   * N'émet jamais d'erreur : le logout ne doit JAMAIS être bloqué.
   *
   * Chaque étape (lecture de la subscription SwPush, attente de la réponse
   * DELETE, unsubscribe local) est bornée dans le temps. Le service worker
   * peut en effet être absent ou inactif, auquel cas `swPush.subscription`
   * ou `swPush.unsubscribe()` n'émettent jamais ; de même, la réponse DELETE
   * peut ne jamais arriver (connectivité, backend down).
   *
   * Budget interne maxi ≈ 2,5s. L'appelant (auth.service.logout) borne en
   * plus l'ensemble à 3s au cas où l'import dynamique lui-même tarderait.
   */
  async unsubscribeForLogout(): Promise<void> {
    // 1) Déterminer l'endpoint : d'abord notre état local (synchrone), sinon
    //    l'abonnement SwPush — avec un délai maxi pour que la DELETE finisse
    //    toujours par partir, même si subscription n'émet jamais.
    let endpoint: string | null = null;
    const st = this._localState();
    if (st?.kind === 'enabled') endpoint = st.endpoint;

    if (!endpoint && this.swPush.isEnabled) {
      endpoint = await withTimeout(
        firstValueFrom(this.swPush.subscription)
          .then(sub => sub?.endpoint ?? null)
          .catch(() => null),
        500,
        null,
      );
    }

    // 2) DELETE : on déclenche la souscription immédiatement (le HTTP part),
    //    puis on attend la réponse avec un budget borné. Même si la réponse
    //    n'arrive jamais, la requête a bien été émise avant clearSession.
    if (endpoint) {
      const delete$ = firstValueFrom(
        this.api.deleteVoid('/notifications/push/subscriptions', { endpoint }),
      ).then(() => undefined).catch(() => undefined);
      await withTimeout(delete$, 1500, undefined);
    }

    // 3) swPush.unsubscribe() peut également ne jamais résoudre si le
    //    service worker n'est pas contrôleur de la page.
    if (this.swPush.isEnabled) {
      await withTimeout(
        this.swPush.unsubscribe().then(() => undefined).catch(() => undefined),
        500,
        undefined,
      );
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
