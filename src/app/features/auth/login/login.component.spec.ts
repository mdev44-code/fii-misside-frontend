import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { throwError } from 'rxjs';
import { provideRouter, Router } from '@angular/router';

import { LoginComponent } from './login.component';
import { AuthService } from '../../../core/auth/auth.service';
import { ToastService } from '../../../core/services/toast.service';

describe('LoginComponent', () => {
  let component: LoginComponent;
  let fixture: ComponentFixture<LoginComponent>;
  let authSpy: jasmine.SpyObj<AuthService>;

  beforeEach(async () => {
    authSpy = jasmine.createSpyObj<AuthService>('AuthService', ['login']);

    await TestBed.configureTestingModule({
      imports: [LoginComponent],
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: authSpy },
        { provide: ToastService, useValue: { success: () => {}, error: () => {} } },
      ],
    }).compileComponents();

    const router = TestBed.inject(Router);
    spyOn(router, 'navigate').and.returnValue(Promise.resolve(true));

    fixture = TestBed.createComponent(LoginComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('affiche le message amber "Serveur injoignable" quand status === 0', () => {
    authSpy.login.and.returnValue(throwError(() => new HttpErrorResponse({ status: 0 })));
    component.form.setValue({ identifier: 'test@example.com', password: 'secret12' });
    component.onSubmit();

    expect(component.errorTone()).toBe('amber');
    expect(component.errorMessage()).toContain('Serveur injoignable');
  });

  it('affiche le message amber "serveur rencontre un problème" quand status >= 500', () => {
    authSpy.login.and.returnValue(throwError(() => new HttpErrorResponse({ status: 503 })));
    component.form.setValue({ identifier: 'test@example.com', password: 'secret12' });
    component.onSubmit();

    expect(component.errorTone()).toBe('amber');
    expect(component.errorMessage()).toContain('serveur rencontre un problème');
  });

  it('affiche le message rouge par défaut pour une 401', () => {
    authSpy.login.and.returnValue(throwError(() =>
      new HttpErrorResponse({ status: 401, error: { message: 'Identifiants invalides.' } }),
    ));
    component.form.setValue({ identifier: 'test@example.com', password: 'secret12' });
    component.onSubmit();

    expect(component.errorTone()).toBe('red');
    expect(component.errorMessage()).toBe('Identifiants invalides.');
  });
});
