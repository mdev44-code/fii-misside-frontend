import { inject } from '@angular/core';
import { CanActivateFn, Router, UrlTree } from '@angular/router';
import { Observable, of } from 'rxjs';
import { catchError, map } from 'rxjs/operators';
import { AuthService } from './auth.service';

export const authGuard: CanActivateFn = (): Observable<boolean | UrlTree> => {
  const auth = inject(AuthService);
  const router = inject(Router);

  // Access token présent et encore valide : laisser passer.
  if (auth.accessToken() && !auth.isTokenExpired()) {
    return of(true);
  }

  // Jamais de jetons orphelins quand on redirige vers /login.
  const toLogin = (): UrlTree => {
    auth.clearSession();
    return router.createUrlTree(['/login']);
  };

  // Pas de refresh token : rien à tenter, on nettoie.
  if (!auth.hasRefreshToken()) {
    return of(toLogin());
  }

  // Access token expiré/absent mais refresh token présent : UN seul essai.
  return auth.refreshToken().pipe(
    map(() => true as boolean | UrlTree),
    catchError(() => of(toLogin())),
  );
};

export const publicGuard: CanActivateFn = () => {
  const auth = inject(AuthService);
  const router = inject(Router);

  if (!auth.isAuthenticated()) {
    return true;
  }

  return router.createUrlTree(['/']);
};
