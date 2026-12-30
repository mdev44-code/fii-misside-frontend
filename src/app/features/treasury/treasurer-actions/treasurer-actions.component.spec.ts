import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { of } from 'rxjs';

import { TreasurerActionsComponent } from './treasurer-actions.component';
import { ApiService } from '../../../core/services/api.service';
import { ToastService } from '../../../core/services/toast.service';
import { ArrearsMember, Family, Member, MonthDetail } from '../../../shared/models';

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

  // Régression : avant correctif, la catégorie d'un membre était déduite de
  // `category_id` du détail du mois. Or ce champ reste `null` si le membre a
  // payé AVANT d'être rangé dans une catégorie. Résultat : un membre classé
  // paraissait "sans catégorie" en arriérés (mois fixes grisés) et en dépôt.
  // La règle est désormais : un membre a une catégorie s'il n'est PAS dans la
  // liste `/contributions/unclassified`.
  it('arriérés : membre classé avec category_id null dans le mois en cours → mois fixes cochables', () => {
    component.contributionMode.set('fixed');

    // Le serveur confirme : ce membre n'est PAS dans la liste des non classés.
    component.unclassifiedIds.set(new Set<string>());
    component.unclassifiedLoaded.set(true);

    // Le mois en cours, pourtant, le retourne avec category_id = null : il
    // avait payé avant d'être classé. On NE doit PAS s'y fier.
    const monthDetail: MonthDetail = {
      month: 4, year: 2026, mode: 'fixed', is_current: true,
      members: [
        {
          member_id: 'm1', full_name: 'Alice Diallo', phone_number: '+221771234567',
          category_id: null, category_name: null,
          expected_amount: null, paid_amount: 5000,
          status: 'paid', paid_late: false, confirmed_at: null,
        },
      ],
      paid_count: 1, total_count: 1, collected: 5000, expected: 5000,
    };
    component.monthDetail.set(monthDetail);
    component.monthDetailLoaded.set(true);

    // Membre ayant un arriéré en mode fixe à régler.
    const arrearsMember: ArrearsMember = {
      member_id: 'm1',
      full_name: 'Alice Diallo',
      months_due: [
        { month: 3, year: 2026, mode: 'fixed', expected_amount: 5000 },
      ],
    };
    component.arrearsMembers.set([arrearsMember]);
    component.arrearsLoaded.set(true);
    component.selectArrearsMember(arrearsMember, new Event('click'));

    // Un membre classé doit être reconnu comme ayant une catégorie, même si le
    // `category_id` du détail du mois en cours est null (mois payé avant le
    // classement).
    expect(component.selectedArrearsMemberHasCategory())
      .withContext('membre classé mais category_id null dans le mois courant')
      .toBeTrue();

    // L'avertissement "sans catégorie" ne doit plus s'afficher.
    expect(component.arrearsNeedsCategoryContext())
      .withContext('a des mois fixed donc un contexte serait nécessaire')
      .toBeTrue();

    // Les mois fixes doivent être cochables : on coche le mois d'arriéré.
    component.toggleArrearsMonth(0);
    const entries = component.arrearsEntries();
    expect(entries.length).toBe(1);
    expect(entries[0].checked)
      .withContext('mois fixe cochable malgré category_id null dans le détail du mois')
      .toBeTrue();
    expect(component.canSubmitArrears())
      .withContext('arriérés validables')
      .toBeTrue();
  });

  // Même règle côté dépôt individuel : un membre classé reste cotisable même
  // quand son `category_id` est null dans le détail du mois.
  it('dépôt individuel : membre classé avec category_id null → selectedMemberHasCategory() reste vrai', () => {
    component.contributionMode.set('fixed');
    component.unclassifiedIds.set(new Set<string>());
    component.unclassifiedLoaded.set(true);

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
    component.members.set([member]);

    // Membre marqué `status: 'paid'` sans category_id : c'est le cas réel.
    const monthDetail: MonthDetail = {
      month: 4, year: 2026, mode: 'fixed', is_current: true,
      members: [
        {
          member_id: 'm1', full_name: 'Alice Diallo', phone_number: '+221771234567',
          category_id: null, category_name: null,
          expected_amount: null, paid_amount: 5000,
          status: 'paid', paid_late: false, confirmed_at: null,
        },
      ],
      paid_count: 1, total_count: 1, collected: 5000, expected: 5000,
    };
    component.monthDetail.set(monthDetail);
    component.monthDetailLoaded.set(true);

    component.selectMember(member, new Event('click'));

    expect(component.selectedMemberHasCategory())
      .withContext('membre dans aucune liste de non classés → a une catégorie')
      .toBeTrue();
  });

  // Même règle côté dépôt famille : un membre classé (donc absent de la liste
  // des non classés) ne doit JAMAIS apparaître comme bloquant "sans catégorie",
  // même quand `category_id` est null dans le détail du mois pour un membre
  // encore pending (par ex. arrière-plan de données en cache).
  it('dépôt famille : un membre classé avec category_id null n\'est pas bloquant', () => {
    component.contributionMode.set('fixed');
    component.unclassifiedIds.set(new Set<string>());  // tout le monde est classé
    component.unclassifiedLoaded.set(true);

    const family: Family = {
      id: 'f1', name: 'Famille Darou', member_count: 1,
      members: [
        { member_id: 'm1', full_name: 'Alice', phone_number: '+221771111111', added_at: new Date().toISOString() },
      ],
      created_by_name: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    const monthDetail: MonthDetail = {
      month: 4, year: 2026, mode: 'fixed', is_current: true,
      members: [
        {
          member_id: 'm1', full_name: 'Alice', phone_number: '+221771111111',
          category_id: null, category_name: null,  // null bien que classé
          expected_amount: null, paid_amount: null,
          status: 'pending', paid_late: false, confirmed_at: null,
        },
      ],
      paid_count: 0, total_count: 1, collected: 0, expected: 5000,
    };
    component.monthDetail.set(monthDetail);
    component.monthDetailLoaded.set(true);
    component.selectedFamily.set(family);

    expect(component.selectedFamilyBlockers())
      .withContext('membre classé → pas de bloquant "sans catégorie"')
      .toEqual([]);
  });
});
