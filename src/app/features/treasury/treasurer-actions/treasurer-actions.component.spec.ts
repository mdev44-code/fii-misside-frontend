import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { of } from 'rxjs';

import { TreasurerActionsComponent } from './treasurer-actions.component';
import { ApiService } from '../../../core/services/api.service';
import { ToastService } from '../../../core/services/toast.service';
import { Family, Member } from '../../../shared/models';

describe('TreasurerActionsComponent', () => {
  let component: TreasurerActionsComponent;
  let fixture: ComponentFixture<TreasurerActionsComponent>;

  beforeEach(async () => {
    // L'API est stubée pour ne jamais appeler de HTTP réel lors du ngOnInit.
    // On renvoie des listes vides pour les endpoints "collection" et null
    // pour les endpoints "objet" (gérés par les subscribers de l'init).
    const apiSpy = jasmine.createSpyObj<ApiService>(
      'ApiService',
      ['get', 'post', 'patch', 'put', 'delete', 'deleteVoid'],
    );
    // callFake typé générique : on renvoie Observable<any> parce que selon
    // le path l'endpoint peut être une collection ou un objet nullable.
    (apiSpy.get as unknown as jasmine.Spy).and.callFake((path: string) => {
      if (path === '/members' || path === '/projects' || path === '/families') {
        return of([]);
      }
      return of(null);
    });

    const toastSpy = jasmine.createSpyObj<ToastService>(
      'ToastService',
      ['show', 'success', 'error', 'warning', 'info'],
    );
    const routeStub: Partial<ActivatedRoute> = {
      snapshot: {
        queryParamMap: { get: () => null } as never,
      } as never,
    };

    await TestBed.configureTestingModule({
      imports: [TreasurerActionsComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: ApiService, useValue: apiSpy },
        { provide: ToastService, useValue: toastSpy },
        { provide: ActivatedRoute, useValue: routeStub },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(TreasurerActionsComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  // Régression : `canSubmitDeposit` lisait `depositForm.get('amount').valid`,
  // qui n'est pas un signal. Le bouton restait désactivé en mode libre même
  // après saisie d'un montant. On vérifie qu'il se réactive bien.
  it('mode libre : sélectionner un membre puis saisir un montant active le bouton Dépôt', () => {
    component.contributionMode.set('free');

    const member: Member = {
      id: 'm1',
      full_name: 'Alice Diallo',
      phone_number: '+221771234567',
      email: null,
      role: 'member',
      status: 'active',
      profile_picture_url: null,
      joined_at: null,
      created_at: new Date().toISOString(),
    };
    component.selectedMember.set(member);
    component.depositForm.patchValue({ member_id: 'm1' });

    // Aucun montant → bouton désactivé.
    expect(component.canSubmitDeposit()).withContext('montant vide').toBeFalse();

    // Saisie d'un montant positif → bouton activé.
    component.depositForm.patchValue({ amount: 5000 });
    expect(component.canSubmitDeposit()).withContext('montant saisi').toBeTrue();

    // Montant remis à zéro → bouton redésactivé.
    component.depositForm.patchValue({ amount: 0 });
    expect(component.canSubmitDeposit()).withContext('montant à 0').toBeFalse();
  });

  it('mode libre : sélectionner une famille puis saisir un montant active le bouton Famille', () => {
    component.contributionMode.set('free');

    const family: Family = {
      id: 'f1',
      name: 'Famille Darou',
      member_count: 2,
      members: [
        {
          member_id: 'a',
          full_name: 'A',
          phone_number: '+221771111111',
          added_at: new Date().toISOString(),
        },
        {
          member_id: 'b',
          full_name: 'B',
          phone_number: '+221772222222',
          added_at: new Date().toISOString(),
        },
      ],
      created_by_name: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    component.selectedFamily.set(family);
    component.familyForm.patchValue({ family_id: 'f1' });

    expect(component.canSubmitFamily()).withContext('montant vide').toBeFalse();

    component.familyForm.patchValue({ total_amount: 15000 });
    expect(component.canSubmitFamily()).withContext('montant saisi').toBeTrue();

    component.familyForm.patchValue({ total_amount: null });
    expect(component.canSubmitFamily()).withContext('montant remis à null').toBeFalse();
  });
});
