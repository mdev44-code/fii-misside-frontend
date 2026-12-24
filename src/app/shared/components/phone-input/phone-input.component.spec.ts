import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { PhoneInputComponent } from './phone-input.component';

describe('PhoneInputComponent', () => {
  let fixture: ComponentFixture<PhoneInputComponent>;
  let component: PhoneInputComponent;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [PhoneInputComponent, ReactiveFormsModule],
    }).compileComponents();

    fixture = TestBed.createComponent(PhoneInputComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('se crée avec le pays SN par défaut', () => {
    expect(component).toBeTruthy();
    expect(component.selected().iso).toBe('SN');
  });

  it('ne propose que SN et GN', () => {
    expect(component.countries.map(c => c.iso).sort()).toEqual(['GN', 'SN']);
  });

  it('writeValue avec un E.164 SN sélectionne SN et affiche le national', () => {
    component.writeValue('+221771234567');
    expect(component.selected().iso).toBe('SN');
    expect(component.display()).toContain('77');
  });

  it('writeValue avec un E.164 GN sélectionne GN', () => {
    component.writeValue('+224622123456');
    expect(component.selected().iso).toBe('GN');
  });

  it('émet l\'E.164 canonique via onChange quand la saisie est valide', () => {
    let emitted: string | null = null;
    component.registerOnChange(v => emitted = v);

    component.onInput({ target: { value: '771234567' } } as any);
    expect(emitted).toBe('+221771234567');
  });

  it('émet une chaîne vide quand la saisie est incomplète', () => {
    let emitted: string | null = null;
    component.registerOnChange(v => emitted = v);

    component.onInput({ target: { value: '77' } } as any);
    expect(emitted).toBe('');
  });

  it('change de pays et ré-émet', () => {
    let emitted: string | null = null;
    component.registerOnChange(v => emitted = v);
    component.writeValue('+221771234567');

    component.selectCountry(component.countries.find(c => c.iso === 'GN')!, new Event('click'));
    // Sans numéro GN valide → vide
    expect(emitted === '' || emitted === null).toBeTrue();
  });

  it('respecte setDisabledState', () => {
    component.setDisabledState(true);
    expect(component.disabled()).toBeTrue();
  });

  it('s\'intègre à un FormControl', () => {
    const fc = new FormControl('');
    component.registerOnChange(v => fc.setValue(v, { emitEvent: false }));
    component.onInput({ target: { value: '77 123 45 67' } } as any);
    expect(fc.value).toBe('+221771234567');
  });
});
