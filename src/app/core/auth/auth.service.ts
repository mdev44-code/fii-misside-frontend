import { Injectable, Injector, inject, signal, computed, NgZone } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Router } from '@angular/router';
import { Observable, tap, throwError } from 'rxjs';
import { map } from 'rxjs/operators';
import { jwtDecode } from 'jwt-decode';
import { environment } from '../../../environments/environment';
import {
  LoginRequest, RegisterRequest, TokenResponse,
  MeResponse, ApiResponse, ChangePasswordRequest, RegisterFromGroupRequest, GroupInviteValidationResponse
} from '../../shared/models';

const STORAGE_KEYS = {
  ACCESS_TOKEN: 'asso_access_token',
  REFRESH_TOKEN: 'asso_refresh_token',
  USER: 'asso_user',
} as const;

// Un jeton est traité comme expiré 30 s avant son `exp` réel.
const EXPIRY_LEEWAY_MS = 30_000;

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly zone = inject(NgZone);
  private readonly injector = inject(Injector);
  private readonly base = `${environment.apiUrl}/auth`;

  // Signals reactifs
  private _user = signal<MeResponse | null>(this.loadUser());
  private _accessToken = signal<string | null>(localStorage.getItem(STORAGE_KEYS.ACCESS_TOKEN));

  readonly user = this._user.asReadonly();
  readonly accessToken = this._accessToken.asReadonly();
  readonly isAuthenticated = computed(() => !!this._accessToken() && !this.isTokenExpired());
  readonly userRole = computed(() => this._user()?.role ?? null);

  // ── Helpers rôles ─────────────────────────────────────────────────────────
  readonly isAdmin      = computed(() => this.userRole() === 'admin');
  readonly isTreasurer  = computed(() => this.userRole() === 'treasurer' || this.userRole() === 'admin');
  readonly isManager    = computed(() => this.userRole() === 'manager'   || this.userRole() === 'admin');

  constructor() {
    // Synchro multi-onglets : un déconnexion dans un autre onglet
    // invalide aussi l'état de celui-ci.
    if (typeof window !== 'undefined') {
      window.addEventListener('storage', (event) => this.onStorageEvent(event));
    }
  }

  // ── LOGIN ──────────────────────────────────────────────────────────────────

  login(payload: LoginRequest): Observable<TokenResponse> {
    return this.http.post<ApiResponse<TokenResponse>>(`${this.base}/login`, payload).pipe(
      map(r => r.data),
      tap(tokens => this.storeTokens(tokens)),
      tap(() => this.fetchMe().subscribe({
        next: () => this.silentResubscribe(),
        error: () => {},
      })),
    );
  }

  /** Réabonnement push sans prompt, après que /me a répondu. Ne jette jamais. */
  private silentResubscribe(): void {
    import('../services/push-notification.service')
      .then(({ PushNotificationService }) => {
        try {
          const push = this.injector.get(PushNotificationService);
          push.init().subscribe({
            next: () => { push.resubscribeIfNeeded(); },
            error: () => {},
          });
        } catch { /* ignore */ }
      })
      .catch(() => {});
  }

  // ── REGISTER (invitation personnelle) ─────────────────────────────────────

  register(payload: RegisterRequest): Observable<TokenResponse> {
    return this.http.post<ApiResponse<TokenResponse>>(`${this.base}/register`, payload).pipe(
      map(r => r.data),
      tap(tokens => this.storeTokens(tokens)),
      tap(() => this.fetchMe().subscribe()),
    );
  }

  // ── REGISTER (invitation groupée) ─────────────────────────────────────────

  registerGroup(payload: RegisterFromGroupRequest): Observable<TokenResponse> {
    return this.http.post<ApiResponse<TokenResponse>>(`${this.base}/register-group`, payload).pipe(
      map(r => r.data),
      tap(tokens => this.storeTokens(tokens)),
      tap(() => this.fetchMe().subscribe()),
    );
  }

  // ── VALIDER TOKEN DE GROUPE (public) ──────────────────────────────────────

  validateGroupToken(token: string): Observable<GroupInviteValidationResponse> {
    return this.http
      .get<ApiResponse<GroupInviteValidationResponse>>(`${this.base}/group-invite/${token}`)
      .pipe(map(r => r.data));
  }

  // ── LOGOUT ────────────────────────────────────────────────────────────────

  /**
   * La requête de désabonnement push doit partir AVANT clearSession() pour
   * que l'intercepteur attache encore l'access_token. Un échec OU UN BLOCAGE
   * du push ne doit jamais empêcher la déconnexion : on borne tout le
   * désabonnement (import dynamique compris) à 3 s, puis on poursuit.
   */
  async logout(): Promise<void> {
    const unsubscribe = (async () => {
      // Import paresseux pour éviter un cycle (push dépend de auth).
      try {
        const { PushNotificationService } = await import('../services/push-notification.service');
        const push = this.injector.get(PushNotificationService);
        await push.unsubscribeForLogout();
      } catch { /* ignore */ }
    })();

    await new Promise<void>(resolve => {
      let done = false;
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        resolve();
      }, 3000);
      unsubscribe.finally(() => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve();
      });
    });

    const refresh = localStorage.getItem(STORAGE_KEYS.REFRESH_TOKEN);
    if (refresh) {
      this.http.post(`${this.base}/logout`, { refresh_token: refresh }).subscribe({
        error: () => {},
      });
    }
    this.clearSession();
    this.router.navigate(['/login']);
  }

  // ── REFRESH ───────────────────────────────────────────────────────────────

  /**
   * Fait un appel /auth/refresh et met à jour l'access token en local.
   * Les erreurs remontent telles quelles au caller — c'est lui qui décide
   * s'il faut `clearSession()` et rediriger (interceptor, guard, initializer).
   */
  refreshToken(): Observable<TokenResponse> {
    const refresh = localStorage.getItem(STORAGE_KEYS.REFRESH_TOKEN);
    if (!refresh) return throwError(() => new Error('No refresh token'));

    return this.http.post<ApiResponse<TokenResponse>>(`${this.base}/refresh`, { refresh_token: refresh }).pipe(
      map(r => r.data),
      tap(tokens => this.storeTokens(tokens)),
    );
  }

  // ── ME ────────────────────────────────────────────────────────────────────

  refreshUser(): void {
    this.fetchMe().subscribe();
  }

  fetchMe(): Observable<MeResponse> {
    return this.http.get<ApiResponse<MeResponse>>(`${this.base}/me`).pipe(
      map(r => r.data),
      tap(user => {
        this._user.set(user);
        localStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(user));
      }),
    );
  }

  // ── CHANGE PASSWORD ───────────────────────────────────────────────────────

  changePassword(payload: ChangePasswordRequest): Observable<void> {
    return this.http.put<ApiResponse<void>>(`${this.base}/password`, payload).pipe(
      map(r => r.data)
    );
  }

  // ── MOT DE PASSE OUBLIÉ ───────────────────────────────────────────────────

  forgotPassword(email: string): Observable<void> {
    return this.http
      .post<ApiResponse<void>>(`${this.base}/forgot-password`, { email })
      .pipe(map(r => r.data));
  }

  verifyResetCode(email: string, code: string): Observable<{ reset_token: string }> {
    return this.http
      .post<ApiResponse<{ reset_token: string }>>(`${this.base}/verify-reset-code`, { email, code })
      .pipe(map(r => r.data));
  }

  resetPassword(reset_token: string, new_password: string, confirm_password: string): Observable<void> {
    return this.http
      .post<ApiResponse<void>>(`${this.base}/reset-password`, { reset_token, new_password, confirm_password })
      .pipe(map(r => r.data));
  }

  // ── HELPERS ───────────────────────────────────────────────────────────────

  hasRole(...roles: string[]): boolean {
    return roles.includes(this.userRole() ?? '');
  }

  /**
   * Un jeton sans claim `exp` ou illisible est considéré comme expiré.
   * Une marge de 30 s avant l'exp réelle est appliquée.
   */
  isTokenExpired(): boolean {
    const token = this._accessToken();
    if (!token) return true;
    try {
      const decoded = jwtDecode<{ exp?: number }>(token);
      if (!decoded || typeof decoded.exp !== 'number') return true;
      return decoded.exp * 1000 - EXPIRY_LEEWAY_MS < Date.now();
    } catch {
      return true;
    }
  }

  hasRefreshToken(): boolean {
    return !!localStorage.getItem(STORAGE_KEYS.REFRESH_TOKEN);
  }

  /** Supprime tokens + user du localStorage et vide les signaux. */
  clearSession(): void {
    localStorage.removeItem(STORAGE_KEYS.ACCESS_TOKEN);
    localStorage.removeItem(STORAGE_KEYS.REFRESH_TOKEN);
    localStorage.removeItem(STORAGE_KEYS.USER);
    this._user.set(null);
    this._accessToken.set(null);
  }

  private storeTokens(tokens: TokenResponse): void {
    localStorage.setItem(STORAGE_KEYS.ACCESS_TOKEN, tokens.access_token);
    localStorage.setItem(STORAGE_KEYS.REFRESH_TOKEN, tokens.refresh_token);
    this._accessToken.set(tokens.access_token);
  }

  private loadUser(): MeResponse | null {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.USER);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  /**
   * Déclenché quand un AUTRE onglet modifie localStorage. Si un des jetons
   * de session disparaît, on considère l'utilisateur déconnecté ici aussi :
   * état mémoire nettoyé et redirection vers /login.
   */
  private onStorageEvent(event: StorageEvent): void {
    if (event.storageArea && event.storageArea !== localStorage) return;

    const key = event.key;
    // `clear()` produit un évènement avec key === null : on regarde quand même.
    if (key !== null && key !== STORAGE_KEYS.ACCESS_TOKEN && key !== STORAGE_KEYS.REFRESH_TOKEN) {
      return;
    }

    const accessGone  = !localStorage.getItem(STORAGE_KEYS.ACCESS_TOKEN);
    const refreshGone = !localStorage.getItem(STORAGE_KEYS.REFRESH_TOKEN);
    if (!accessGone && !refreshGone) return;

    this.zone.run(() => {
      this._accessToken.set(null);
      this._user.set(null);
      this.router.navigate(['/login']);
    });
  }
}
