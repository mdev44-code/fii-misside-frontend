import { TestBed } from '@angular/core/testing';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { provideRouter, Router } from '@angular/router';

import { AuthService } from './auth.service';
import { PushNotificationService } from '../services/push-notification.service';
import { environment } from '../../../environments/environment';

/** Attente courte, bornée, pour laisser respirer les microtasks (y compris dynamic import). */
async function flushMicrotasks(times = 30): Promise<void> {
  for (let i = 0; i < times; i++) {
    await Promise.resolve();
  }
}

describe('AuthService', () => {
  let service: AuthService;
  let httpCtrl: HttpTestingController;
  let pushSpy: jasmine.SpyObj<PushNotificationService>;
  let router: Router;

  beforeEach(() => {
    localStorage.clear();
    pushSpy = jasmine.createSpyObj<PushNotificationService>(
      'PushNotificationService',
      ['unsubscribeForLogout', 'init', 'resubscribeIfNeeded'],
    );
    pushSpy.unsubscribeForLogout.and.returnValue(Promise.resolve());

    TestBed.configureTestingModule({
      imports: [HttpClientTestingModule],
      providers: [
        provideRouter([]),
        AuthService,
        { provide: PushNotificationService, useValue: pushSpy },
      ],
    });
    service = TestBed.inject(AuthService);
    httpCtrl = TestBed.inject(HttpTestingController);
    router = TestBed.inject(Router);
    spyOn(router, 'navigate').and.returnValue(Promise.resolve(true));
  });

  afterEach(() => {
    httpCtrl.verify();
    localStorage.clear();
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  it('logout() appelle unsubscribeForLogout AVANT clearSession (token encore présent)', async () => {
    localStorage.setItem('asso_access_token', 'ACCESS');
    localStorage.setItem('asso_refresh_token', 'REFRESH');

    pushSpy.unsubscribeForLogout.and.callFake(async () => {
      // À ce moment, le token ne doit PAS encore avoir été effacé.
      expect(localStorage.getItem('asso_access_token')).toBe('ACCESS');
    });

    const p = service.logout();

    // Laisser le dynamic import + unsubscribe résoudre.
    await flushMicrotasks();

    expect(pushSpy.unsubscribeForLogout).toHaveBeenCalled();

    const req = httpCtrl.expectOne(`${environment.apiUrl}/auth/logout`);
    req.flush({ success: true, message: '', data: {} });

    await p;

    expect(localStorage.getItem('asso_access_token')).toBeNull();
    expect(router.navigate).toHaveBeenCalledWith(['/login']);
  });

  it('logout() continue même si unsubscribeForLogout échoue', async () => {
    localStorage.setItem('asso_access_token', 'ACCESS');
    localStorage.setItem('asso_refresh_token', 'REFRESH');
    pushSpy.unsubscribeForLogout.and.returnValue(Promise.reject(new Error('push offline')));

    const p = service.logout();
    await flushMicrotasks();

    const req = httpCtrl.expectOne(`${environment.apiUrl}/auth/logout`);
    req.flush({ success: true, message: '', data: {} });

    await p;

    expect(localStorage.getItem('asso_access_token')).toBeNull();
    expect(router.navigate).toHaveBeenCalledWith(['/login']);
  });
});
