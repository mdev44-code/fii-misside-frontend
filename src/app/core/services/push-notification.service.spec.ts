import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { SwPush } from '@angular/service-worker';
import { NEVER, of } from 'rxjs';

import { PushNotificationService } from './push-notification.service';
import { AuthService } from '../auth/auth.service';
import { environment } from '../../../environments/environment';

/** Fake PushSubscription suffisant pour subToBody. */
function makeSub(endpoint: string) {
  return {
    endpoint,
    toJSON: () => ({
      endpoint,
      keys: { p256dh: 'P256DH_KEY', auth: 'AUTH_KEY' },
    }),
  } as unknown as PushSubscription;
}

describe('PushNotificationService', () => {
  let service: PushNotificationService;
  let httpCtrl: HttpTestingController;
  let swPushSpy: jasmine.SpyObj<SwPush> & { isEnabled: boolean };

  const userId = 'user-123';

  function setUp(opts: {
    isEnabled?: boolean;
    permission?: NotificationPermission;
    subscription?: any;
  } = {}) {
    localStorage.clear();
    const authStub = {
      isAuthenticated: () => true,
      user: () => ({ id: userId }),
    };

    const push = jasmine.createSpyObj<SwPush>(
      'SwPush',
      ['requestSubscription', 'unsubscribe'],
      { subscription: (opts.subscription ?? of(null)) as any },
    );
    (push as any).isEnabled = opts.isEnabled ?? true;

    TestBed.configureTestingModule({
      imports: [HttpClientTestingModule],
      providers: [
        PushNotificationService,
        { provide: AuthService, useValue: authStub },
        { provide: SwPush, useValue: push },
      ],
    });

    service = TestBed.inject(PushNotificationService);
    httpCtrl = TestBed.inject(HttpTestingController);
    swPushSpy = TestBed.inject(SwPush) as any;

    // Permission par défaut mockée via la propriété globale.
    if (opts.permission !== undefined && typeof Notification !== 'undefined') {
      Object.defineProperty(Notification, 'permission', {
        value: opts.permission,
        configurable: true,
      });
    }
  }

  afterEach(() => {
    httpCtrl.verify();
    localStorage.clear();
  });

  it('init() charge la clé publique et le flag enabled', () => {
    setUp();
    service.init().subscribe();

    const req = httpCtrl.expectOne(`${environment.apiUrl}/notifications/push/public-key`);
    expect(req.request.method).toBe('GET');
    req.flush({ success: true, message: '', data: { public_key: 'PUB', enabled: true } });

    expect(service.serverEnabled()).toBeTrue();
  });

  it("init() met serverEnabled à false si l'API échoue", () => {
    setUp();
    service.init().subscribe();

    const req = httpCtrl.expectOne(`${environment.apiUrl}/notifications/push/public-key`);
    req.flush('boom', { status: 500, statusText: 'Server Error' });

    expect(service.serverEnabled()).toBeFalse();
  });

  it('enable() poste l\'abonnement et persiste "enabled" par membre', async () => {
    setUp();
    service.init().subscribe();
    httpCtrl.expectOne(`${environment.apiUrl}/notifications/push/public-key`)
      .flush({ success: true, message: '', data: { public_key: 'PUB', enabled: true } });

    swPushSpy.requestSubscription.and.returnValue(Promise.resolve(makeSub('https://push/abc')));

    const p = service.enable();
    // Laisse le microtask s'exécuter pour que requestSubscription résolve.
    await Promise.resolve();

    const req = httpCtrl.expectOne(`${environment.apiUrl}/notifications/push/subscriptions`);
    expect(req.request.method).toBe('POST');
    expect(req.request.body.endpoint).toBe('https://push/abc');
    expect(req.request.body.keys.p256dh).toBe('P256DH_KEY');
    req.flush({ success: true, message: '', data: {} });

    const ok = await p;
    expect(ok).toBeTrue();

    const raw = localStorage.getItem(`push_pref_${userId}`);
    expect(raw).toBeTruthy();
    const parsed = JSON.parse(raw!);
    expect(parsed.kind).toBe('enabled');
    expect(parsed.endpoint).toBe('https://push/abc');
  });

  it('disable() DELETE avec body endpoint et persiste "disabled"', async () => {
    setUp();
    localStorage.setItem(
      `push_pref_${userId}`,
      JSON.stringify({ kind: 'enabled', endpoint: 'https://push/xyz' }),
    );
    // Recharge l'état local via init.
    service.init().subscribe();
    httpCtrl.expectOne(`${environment.apiUrl}/notifications/push/public-key`)
      .flush({ success: true, message: '', data: { public_key: 'PUB', enabled: true } });

    swPushSpy.unsubscribe.and.returnValue(Promise.resolve());

    const p = service.disable();

    const req = httpCtrl.expectOne(`${environment.apiUrl}/notifications/push/subscriptions`);
    expect(req.request.method).toBe('DELETE');
    expect(req.request.body).toEqual({ endpoint: 'https://push/xyz' });
    req.flush({ success: true, message: '', data: {} });

    await p;

    const parsed = JSON.parse(localStorage.getItem(`push_pref_${userId}`)!);
    expect(parsed.kind).toBe('disabled');
  });

  it('snoozeHomeBanner() persiste "later" avec une échéance future', () => {
    setUp();
    service.snoozeHomeBanner();
    const parsed = JSON.parse(localStorage.getItem(`push_pref_${userId}`)!);
    expect(parsed.kind).toBe('later');
    expect(parsed.until).toBeGreaterThan(Date.now());
  });

  it('unsubscribeForLogout() envoie DELETE si un endpoint existe en local', async () => {
    setUp();
    localStorage.setItem(
      `push_pref_${userId}`,
      JSON.stringify({ kind: 'enabled', endpoint: 'https://push/logout' }),
    );
    service.init().subscribe();
    httpCtrl.expectOne(`${environment.apiUrl}/notifications/push/public-key`)
      .flush({ success: true, message: '', data: { public_key: 'PUB', enabled: true } });

    swPushSpy.unsubscribe.and.returnValue(Promise.resolve());

    const p = service.unsubscribeForLogout();

    const req = httpCtrl.expectOne(`${environment.apiUrl}/notifications/push/subscriptions`);
    expect(req.request.method).toBe('DELETE');
    expect(req.request.body).toEqual({ endpoint: 'https://push/logout' });
    req.flush({ success: true, message: '', data: {} });

    await p;
    expect(swPushSpy.unsubscribe).toHaveBeenCalled();
  });

  it('unsubscribeForLogout() ne jette pas si DELETE échoue', async () => {
    setUp();
    localStorage.setItem(
      `push_pref_${userId}`,
      JSON.stringify({ kind: 'enabled', endpoint: 'https://push/logout' }),
    );
    service.init().subscribe();
    httpCtrl.expectOne(`${environment.apiUrl}/notifications/push/public-key`)
      .flush({ success: true, message: '', data: { public_key: 'PUB', enabled: true } });

    swPushSpy.unsubscribe.and.returnValue(Promise.resolve());

    const p = service.unsubscribeForLogout();
    const req = httpCtrl.expectOne(`${environment.apiUrl}/notifications/push/subscriptions`);
    req.flush('nope', { status: 500, statusText: 'Server Error' });

    await expectAsync(p).toBeResolved();
  });

  it('unsubscribeForLogout() se termine même si DELETE ne répond jamais', fakeAsync(() => {
    setUp();
    localStorage.setItem(
      `push_pref_${userId}`,
      JSON.stringify({ kind: 'enabled', endpoint: 'https://push/hang' }),
    );
    service.init().subscribe();
    httpCtrl.expectOne(`${environment.apiUrl}/notifications/push/public-key`)
      .flush({ success: true, message: '', data: { public_key: 'PUB', enabled: true } });

    swPushSpy.unsubscribe.and.returnValue(Promise.resolve());

    let settled = false;
    service.unsubscribeForLogout().then(() => { settled = true; });

    // Microtasks → la DELETE a bien PARTI avant tout clearSession.
    tick();
    const req = httpCtrl.expectOne(`${environment.apiUrl}/notifications/push/subscriptions`);
    expect(req.request.method).toBe('DELETE');
    // On NE flush PAS la réponse — simule un backend qui ne répond jamais.

    // Avant l'échéance interne (1500 ms), rien n'a bougé.
    tick(1400);
    expect(settled).toBeFalse();

    // Après le budget interne cumulé (~2500 ms), la promesse résout.
    tick(2000);
    expect(settled).toBeTrue();

    // Nettoyage : on répond tard à la requête pour satisfaire httpCtrl.verify().
    req.flush({ success: true, message: '', data: {} });
    tick();
  }));

  it("unsubscribeForLogout() se termine même si swPush.subscription n'émet jamais", fakeAsync(() => {
    // Pas d'endpoint local → le service tente de lire swPush.subscription,
    // qui ne doit JAMAIS bloquer la déconnexion.
    setUp({ subscription: NEVER });
    service.init().subscribe();
    httpCtrl.expectOne(`${environment.apiUrl}/notifications/push/public-key`)
      .flush({ success: true, message: '', data: { public_key: 'PUB', enabled: true } });

    swPushSpy.unsubscribe.and.returnValue(Promise.resolve());

    let settled = false;
    service.unsubscribeForLogout().then(() => { settled = true; });

    // Aucun endpoint connu → aucune DELETE ne doit être émise.
    tick();
    httpCtrl.expectNone(`${environment.apiUrl}/notifications/push/subscriptions`);

    // Budget interne : ~500 ms pour la subscription + ~500 ms pour l'unsubscribe.
    tick(1200);
    expect(settled).toBeTrue();
  }));
});
