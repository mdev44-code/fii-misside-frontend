import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { PhoneInputComponent } from './phone-input.component';

describe('PhoneInputComponent', () => {
  let fixture: ComponentFixture<PhoneInputComponent>;
  let component: PhoneInputComponent;
  let input: HTMLInputElement;

  function typeInto(el: HTMLInputElement, value: string, caret?: number): void {
    el.value = value;
    if (caret !== undefined) {
      try { el.setSelectionRange(caret, caret); } catch { /* unsupported */ }
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    fixture.detectChanges();
  }

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [PhoneInputComponent, ReactiveFormsModule],
    }).compileComponents();

    fixture = TestBed.createComponent(PhoneInputComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    input = fixture.nativeElement.querySelector('input.phone-input') as HTMLInputElement;
  });

  // ── Base ──────────────────────────────────────────────────────────────
  it('se crée avec le pays SN par défaut', () => {
    expect(component).toBeTruthy();
    expect(component.selected().iso).toBe('SN');
  });

  it('ne propose que SN et GN', () => {
    expect(component.countries.map(c => c.iso).sort()).toEqual(['GN', 'SN']);
  });

  // ── writeValue ────────────────────────────────────────────────────────
  it('writeValue avec un E.164 SN sélectionne SN et affiche le national formaté', () => {
    component.writeValue('+221771234567');
    fixture.detectChanges();
    expect(component.selected().iso).toBe('SN');
    expect(component.display()).toBe('77 123 45 67');
    expect(input.value).toBe('77 123 45 67');
  });

  it('writeValue avec un E.164 GN sélectionne GN et formate', () => {
    component.writeValue('+224622123456');
    fixture.detectChanges();
    expect(component.selected().iso).toBe('GN');
    expect(component.display()).toBe('622 12 34 56');
    expect(input.value).toBe('622 12 34 56');
  });

  it('writeValue avec null/vide remet le champ à vide', () => {
    component.writeValue('+221771234567');
    fixture.detectChanges();
    component.writeValue(null);
    fixture.detectChanges();
    expect(component.display()).toBe('');
    expect(input.value).toBe('');
  });

  // ── Frappe au clavier ─────────────────────────────────────────────────
  it('formate à la frappe le numéro SN complet dans l\'élément <input>', () => {
    typeInto(input, '770000000');
    expect(input.value).toBe('77 000 00 00');
    expect(component.display()).toBe('77 000 00 00');
  });

  it('formate à la frappe un numéro SN valide et émet l\'E.164 canonique', () => {
    const fc = new FormControl<string>('', { nonNullable: true });
    component.registerOnChange((v: string) => fc.setValue(v, { emitEvent: false }));

    typeInto(input, '771234567');
    expect(input.value).toBe('77 123 45 67');
    expect(fc.value).toBe('+221771234567');
  });

  it('émet une chaîne vide quand la saisie est incomplète', () => {
    const fc = new FormControl<string>('', { nonNullable: true });
    component.registerOnChange((v: string) => fc.setValue(v, { emitEvent: false }));
    typeInto(input, '77');
    expect(fc.value).toBe('');
    expect(input.value).toBe('77');
  });

  // ── Curseur ───────────────────────────────────────────────────────────
  it('conserve la position du curseur quand on efface un chiffre au milieu', () => {
    // Pré-remplir "77 123 45 67"
    typeInto(input, '771234567');
    expect(input.value).toBe('77 123 45 67');

    // Positionner le curseur juste après le "3" (index 6 : "77 123|...")
    // puis effacer le "3" → l'utilisateur voit "77 12 45 67" avec curseur après "12"
    input.value = '77 12 45 67';
    input.setSelectionRange(5, 5);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    fixture.detectChanges();

    expect(input.value).toBe('77 124 56 7');
    // 4 chiffres avant le curseur : "77 1" → curseur à la position juste après le 4e chiffre
    // "77 124 56 7" : chiffres à 0,1,3,4,5,7,8,10. 4e chiffre (index 3 dans la liste) → pos 5.
    expect(input.selectionStart).toBe(5);
  });

  it('effacement fonctionne à travers les espaces', () => {
    typeInto(input, '771234567'); // "77 123 45 67"

    // L'utilisateur tente d'effacer l'espace entre "123" et "45".
    // Le navigateur supprime le char à l'index 6 (l'espace) → "77 12345 67", caret à 6.
    input.value = '77 12345 67';
    input.setSelectionRange(6, 6);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    fixture.detectChanges();

    // Reformaté en "77 123 45 67" ; caret conservé après les 5 chiffres "77123".
    expect(input.value).toBe('77 123 45 67');
    expect(input.selectionStart).toBe(6);
  });

  // ── Collage international ─────────────────────────────────────────────
  it('collage « +221 77 123 45 67 » bascule sur SN et affiche le national', () => {
    // Démarre sur GN pour vérifier la bascule
    const gn = component.countries.find(c => c.iso === 'GN')!;
    component.selectCountry(gn, new Event('click'));
    fixture.detectChanges();
    expect(component.selected().iso).toBe('GN');

    typeInto(input, '+221 77 123 45 67');
    expect(component.selected().iso).toBe('SN');
    expect(input.value).toBe('77 123 45 67');
    expect(component.display()).toBe('77 123 45 67');
  });

  it('collage « +224 622 12 34 56 » bascule sur GN', () => {
    typeInto(input, '+224 622 12 34 56');
    expect(component.selected().iso).toBe('GN');
    expect(input.value).toBe('622 12 34 56');
  });

  it('collage « 00221771234567 » bascule sur SN et affiche le national', () => {
    typeInto(input, '00221771234567');
    expect(component.selected().iso).toBe('SN');
    expect(input.value).toBe('77 123 45 67');
  });

  it('collage d\'un indicatif non autorisé (+33) ne change pas le sélecteur et émet ""', () => {
    const fc = new FormControl<string>('', { nonNullable: true });
    component.registerOnChange((v: string) => fc.setValue(v, { emitEvent: false }));
    const before = component.selected().iso;

    typeInto(input, '+33612345678');
    expect(component.selected().iso).toBe(before);
    expect(fc.value).toBe('');
  });

  // ── Changement de pays ────────────────────────────────────────────────
  it('reformate le numéro saisi quand on change de pays', () => {
    typeInto(input, '771234567');
    expect(input.value).toBe('77 123 45 67');

    const gn = component.countries.find(c => c.iso === 'GN')!;
    component.selectCountry(gn, new Event('click'));
    fixture.detectChanges();

    expect(component.selected().iso).toBe('GN');
    // Les mêmes 9 chiffres, reformatés pour GN : "771 23 45 67".
    expect(component.display()).toBe('771 23 45 67');
  });

  // ── FormControl integration ───────────────────────────────────────────
  it('s\'intègre à un FormControl', () => {
    const fc = new FormControl<string>('', { nonNullable: true });
    component.registerOnChange((v: string) => fc.setValue(v, { emitEvent: false }));
    typeInto(input, '77 123 45 67');
    expect(fc.value).toBe('+221771234567');
  });

  it('respecte setDisabledState', () => {
    component.setDisabledState(true);
    fixture.detectChanges();
    expect(component.disabled()).toBeTrue();
    expect(input.disabled).toBeTrue();
  });
});
