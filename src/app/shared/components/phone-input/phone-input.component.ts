import { Component, HostListener, Input, forwardRef, signal } from '@angular/core';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';
import { AsYouType, parsePhoneNumberFromString, CountryCode } from 'libphonenumber-js/min';
import { PHONE_ALLOWED_COUNTRIES, PHONE_DEFAULT_COUNTRY, toCanonicalPhone } from '../../utils/phone.util';

interface CountryOption {
  iso: CountryCode;
  code: string;
  name: string;
  flag: string;
  placeholder: string;
}

const COUNTRY_OPTIONS: CountryOption[] = [
  { iso: 'SN', code: '+221', name: 'Sénégal', flag: '🇸🇳', placeholder: '77 123 45 67' },
  { iso: 'GN', code: '+224', name: 'Guinée',  flag: '🇬🇳', placeholder: '62 123 45 67' },
];

@Component({
  selector: 'app-phone-input',
  standalone: true,
  imports: [],
  templateUrl: './phone-input.component.html',
  styleUrl: './phone-input.component.scss',
  providers: [{
    provide: NG_VALUE_ACCESSOR,
    useExisting: forwardRef(() => PhoneInputComponent),
    multi: true,
  }],
})
export class PhoneInputComponent implements ControlValueAccessor {
  @Input() inputId = 'phone';
  @Input() invalid = false;
  @Input() autocomplete: 'tel-national' | 'tel' | 'off' = 'tel-national';

  readonly countries = COUNTRY_OPTIONS.filter(c => PHONE_ALLOWED_COUNTRIES.includes(c.iso));

  selected = signal<CountryOption>(this.countries.find(c => c.iso === PHONE_DEFAULT_COUNTRY) ?? this.countries[0]);
  showDropdown = signal(false);
  display = signal('');
  disabled = signal(false);

  private onChange: (value: string) => void = () => {};
  private onTouched: () => void = () => {};

  // ── ControlValueAccessor ───────────────────────────────────────────────
  writeValue(value: string | null): void {
    if (!value) {
      this.display.set('');
      return;
    }
    const parsed = parsePhoneNumberFromString(String(value));
    if (parsed && parsed.country) {
      const country = this.countries.find(c => c.iso === parsed.country);
      if (country) this.selected.set(country);
      this.display.set(parsed.formatNational());
    } else {
      this.display.set(String(value));
    }
  }
  registerOnChange(fn: (value: string) => void): void { this.onChange = fn; }
  registerOnTouched(fn: () => void): void { this.onTouched = fn; }
  setDisabledState(isDisabled: boolean): void { this.disabled.set(isDisabled); }

  // ── UI ─────────────────────────────────────────────────────────────────
  toggleDropdown(event: Event): void {
    event.stopPropagation();
    if (!this.disabled()) this.showDropdown.update(v => !v);
  }

  selectCountry(country: CountryOption, event: Event): void {
    event.stopPropagation();
    this.selected.set(country);
    this.showDropdown.set(false);
    this.emit(this.display());
  }

  @HostListener('document:click')
  closeDropdown(): void {
    this.showDropdown.set(false);
  }

  onInput(event: Event): void {
    const raw = (event.target as HTMLInputElement).value;
    const formatted = this.formatAsYouType(raw);
    this.display.set(formatted);
    // Positionne le caret en fin, car AsYouType peut avoir changé la longueur.
    const el = event.target as HTMLInputElement;
    el.value = formatted;
    this.emit(formatted);
  }

  onBlur(): void {
    this.onTouched();
  }

  private formatAsYouType(input: string): string {
    const country = this.selected().iso;
    const formatter = new AsYouType(country);
    return formatter.input(input);
  }

  private emit(displayValue: string): void {
    const canonical = toCanonicalPhone(displayValue, this.selected().iso);
    this.onChange(canonical ?? '');
  }

  placeholder(): string {
    return this.selected().placeholder;
  }
}
