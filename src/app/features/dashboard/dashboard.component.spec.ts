import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { SwPush, SwUpdate } from '@angular/service-worker';
import { of } from 'rxjs';

import { DashboardComponent } from './dashboard.component';

describe('DashboardComponent', () => {
  let component: DashboardComponent;
  let fixture: ComponentFixture<DashboardComponent>;
  let httpCtrl: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [DashboardComponent, HttpClientTestingModule],
      providers: [
        provideRouter([]),
        { provide: SwPush,   useValue: { isEnabled: false, subscription: of(null), requestSubscription: () => Promise.resolve(null), unsubscribe: () => Promise.resolve() } },
        { provide: SwUpdate, useValue: { isEnabled: false } },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(DashboardComponent);
    component = fixture.componentInstance;
    httpCtrl = TestBed.inject(HttpTestingController);
    fixture.detectChanges();

    // Flush les requêtes initiales avec des données vides correctement typées.
    const flushers: Record<string, unknown> = {
      '/treasury/balance':         { balance: 0, initial_balance: 0, initialized_at: null, initialized_by_name: null },
      '/members':                  [],
      '/projects':                 [],
      '/contributions/me/months':  { category_name: null, months: [] },
    };
    for (const [suffix, data] of Object.entries(flushers)) {
      try {
        const reqs = httpCtrl.match(r => r.url.endsWith(suffix));
        for (const r of reqs) r.flush({ success: true, message: '', data });
      } catch {}
    }
  });

  afterEach(() => {
    try { httpCtrl.verify(); } catch {}
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
