import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';

import { NavbarComponent, BroadcastNotification } from './navbar.component';
import { AuthService } from '../../../core/auth/auth.service';
import { environment } from '../../../../environments/environment';

function notif(id: string, read: boolean): BroadcastNotification {
  return {
    id,
    type: 'general',
    content: 'x',
    triggered_by: null,
    is_read: read,
    read_at: null,
    created_at: new Date().toISOString(),
  };
}

describe('NavbarComponent', () => {
  let component: NavbarComponent;
  let fixture: ComponentFixture<NavbarComponent>;
  let httpCtrl: HttpTestingController;

  beforeEach(async () => {
    const authStub = {
      isAuthenticated: () => false, // bloque le setInterval dans ngOnInit
      user: () => null,
      isTreasurer: () => false,
      logout: () => {},
    };

    await TestBed.configureTestingModule({
      imports: [NavbarComponent, HttpClientTestingModule],
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: authStub },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(NavbarComponent);
    component = fixture.componentInstance;
    httpCtrl = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
  });

  afterEach(() => httpCtrl.verify());

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it("n'appelle PAS /notifications/read-all à l'ouverture du panneau", () => {
    component.notifications.set([notif('a', false), notif('b', false)]);
    component.unreadCount.set(2);

    component.toggleNotifPanel(new Event('click'));

    // Seule la liste doit être chargée, pas de read-all.
    const list = httpCtrl.expectOne(`${environment.apiUrl}/notifications`);
    list.flush({ success: true, message: '', data: [] });

    httpCtrl.expectNone(`${environment.apiUrl}/notifications/read-all`);

    // Le compteur de non lues n'a pas changé.
    expect(component.unreadCount()).toBe(2);
  });

  it('markAllAsRead() PATCH /notifications/read-all et met tout à zéro', () => {
    component.notifications.set([notif('a', false), notif('b', true)]);
    component.unreadCount.set(1);

    component.markAllAsRead();

    const req = httpCtrl.expectOne(`${environment.apiUrl}/notifications/read-all`);
    expect(req.request.method).toBe('PATCH');
    req.flush({ success: true, message: '', data: {} });

    expect(component.unreadCount()).toBe(0);
    expect(component.notifications().every(n => n.is_read)).toBeTrue();
  });

  it("markAllAsRead() ne fait rien s'il n'y a pas de non lues", () => {
    component.notifications.set([notif('a', true)]);
    component.unreadCount.set(0);

    component.markAllAsRead();
    httpCtrl.expectNone(`${environment.apiUrl}/notifications/read-all`);
    expect(component.unreadCount()).toBe(0);
  });

  it('markAsRead() décrémente le compteur et marque la notification lue', () => {
    const n = notif('a', false);
    component.notifications.set([n]);
    component.unreadCount.set(3);

    component.markAsRead(n, new Event('click'));

    const req = httpCtrl.expectOne(`${environment.apiUrl}/notifications/a/read`);
    expect(req.request.method).toBe('PATCH');
    req.flush({ success: true, message: '', data: {} });

    expect(component.unreadCount()).toBe(2);
    expect(component.notifications()[0].is_read).toBeTrue();
  });

  it('markAsRead() ne descend jamais sous zéro', () => {
    const n = notif('a', false);
    component.notifications.set([n]);
    component.unreadCount.set(0);

    component.markAsRead(n, new Event('click'));

    const req = httpCtrl.expectOne(`${environment.apiUrl}/notifications/a/read`);
    req.flush({ success: true, message: '', data: {} });

    expect(component.unreadCount()).toBe(0);
  });
});
