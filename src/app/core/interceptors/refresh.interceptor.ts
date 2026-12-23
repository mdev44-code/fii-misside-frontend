import {
  HttpInterceptorFn, HttpErrorResponse, HttpContextToken, HttpRequest,
} from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { Observable, catchError, shareReplay, switchMap, tap, throwError } from 'rxjs';
import { AuthService } from '../auth/auth.service';
import { TokenResponse } from '../../shared/models';

/** Marque une requête rejouée après refresh pour qu'elle ne soit pas rejouée deux fois. */
const IS_RETRY = new HttpContextToken<boolean>(() => false);

/**
 * Un seul refresh en vol à la fois. Toutes les requêtes qui prennent un 401
 * en parallèle s'abonnent à ce même Observable et reçoivent les mêmes tokens.
 * `tap` remet la variable à null dès la réponse (succès ou erreur) pour que
 * le prochain burst de 401 puisse re-déclencher un refresh.
 */
let refresh$: Observable<TokenResponse> | null = null;

function sharedRefresh(auth: AuthService): Observable<TokenResponse> {
  if (!refresh$) {
    refresh$ = auth.refreshToken().pipe(
      tap({
        next: () => { refresh$ = null; },
        error: () => { refresh$ = null; },
      }),
      shareReplay({ bufferSize: 1, refCount: false }),
    );
  }
  return refresh$;
}

function isAuthEndpoint(req: HttpRequest<unknown>): boolean {
  return req.url.includes('/auth/login')
      || req.url.includes('/auth/refresh')
      || req.url.includes('/auth/register');
}

export const refreshInterceptor: HttpInterceptorFn = (req, next) => {
  const auth = inject(AuthService);
  const router = inject(Router);

  return next(req).pipe(
    catchError((err: HttpErrorResponse) => {
      if (err.status !== 401 || isAuthEndpoint(req)) {
        return throwError(() => err);
      }

      // La requête rejouée a repris un 401 : on arrête là, on nettoie.
      if (req.context.get(IS_RETRY)) {
        auth.clearSession();
        router.navigate(['/login']);
        return throwError(() => err);
      }

      // Pas de refresh token disponible : nettoyage immédiat.
      if (!auth.hasRefreshToken()) {
        auth.clearSession();
        router.navigate(['/login']);
        return throwError(() => err);
      }

      return sharedRefresh(auth).pipe(
        switchMap(tokens => {
          const retried = req.clone({
            setHeaders: { Authorization: `Bearer ${tokens.access_token}` },
            context: req.context.set(IS_RETRY, true),
          });
          return next(retried);
        }),
        catchError(refreshErr => {
          auth.clearSession();
          router.navigate(['/login']);
          return throwError(() => refreshErr);
        }),
      );
    }),
  );
};
