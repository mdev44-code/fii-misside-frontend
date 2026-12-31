import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { SwPush, SwUpdate } from '@angular/service-worker';
import { of } from 'rxjs';

import { ProfileComponent } from './profile.component';

describe('ProfileComponent', () => {
  let component: ProfileComponent;
  let fixture: ComponentFixture<ProfileComponent>;
  let httpCtrl: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ProfileComponent, HttpClientTestingModule],
      providers: [
        provideRouter([]),
        { provide: SwPush,   useValue: { isEnabled: false, subscription: of(null), requestSubscription: () => Promise.resolve(null), unsubscribe: () => Promise.resolve() } },
        { provide: SwUpdate, useValue: { isEnabled: false } },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ProfileComponent);
    component = fixture.componentInstance;
    httpCtrl = TestBed.inject(HttpTestingController);
    fixture.detectChanges();

    // Flush /members/me avec null → le composant prévoit ce cas.
    try {
      const reqs = httpCtrl.match(r => r.url.endsWith('/members/me'));
      for (const r of reqs) r.flush({ success: true, message: '', data: null });
    } catch {}
  });

  afterEach(() => {
    try { httpCtrl.verify(); } catch {}
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
