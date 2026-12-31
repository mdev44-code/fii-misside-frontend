import { ApplicationConfig, APP_INITIALIZER, isDevMode, Injector } from '@angular/core';
import { provideRouter, withViewTransitions } from '@angular/router';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { provideAnimations } from '@angular/platform-browser/animations';
import { provideServiceWorker } from '@angular/service-worker';
import { routes } from './app.routes';
import { authInterceptor } from './core/interceptors/auth.interceptor';
import { refreshInterceptor } from './core/interceptors/refresh.interceptor';
import { AuthService } from './core/auth/auth.service';
import { PushNotificationService } from './core/services/push-notification.service';

/**
 * Au démarrage : si une session est présente côté client, on la valide auprès
 * du serveur avec /auth/me. L'interceptor de refresh gère automatiquement un
 * 401 (il tente le refresh, puis clearSession + /login en cas d'échec).
 * - 5xx / erreur réseau : on ne bloque pas le démarrage et on garde la session.
 * - 401 après refresh : clearSession() fait par l'interceptor.
 * Succès : asso_user est remplacé par la version serveur (fait par fetchMe).
 */
function initAuthFactory(auth: AuthService, injector: Injector): () => Promise<void> {
  return () => {
    const tryResubscribe = () => {
      try {
        const push = injector.get(PushNotificationService);
        push.init().subscribe({
          next: () => { push.resubscribeIfNeeded(); },
          error: () => {},
        });
      } catch { /* ignore */ }
    };

    if (!auth.accessToken() && !auth.hasRefreshToken()) {
      return Promise.resolve();
    }
    return new Promise<void>(resolve => {
      auth.fetchMe().subscribe({
        next: () => { tryResubscribe(); resolve(); },
        error: () => resolve(),
      });
    });
  };
}

export const appConfig: ApplicationConfig = {
  providers: [
    provideRouter(routes, withViewTransitions()),
    provideHttpClient(withInterceptors([authInterceptor, refreshInterceptor])),
    provideAnimations(),
    provideServiceWorker('ngsw-worker.js', {
      enabled: !isDevMode(),
      registrationStrategy: 'registerWhenStable:30000',
    }),
    {
      provide: APP_INITIALIZER,
      useFactory: initAuthFactory,
      deps: [AuthService, Injector],
      multi: true,
    },
  ],
};
