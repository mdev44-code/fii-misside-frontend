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
      const national = parsed.nationalNumber ?? '';
      this.display.set(this.formatNational(national, (country ?? this.selected()).iso));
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
    this.showDropdown.set(false);
    if (this.selected().iso === country.iso) return;

    this.selected.set(country);
    const digits = this.extractDigits(this.display());
    const formatted = this.formatNational(digits, country.iso);
    this.display.set(formatted);
    this.emit(formatted);
  }

  @HostListener('document:click')
  closeDropdown(): void {
    this.showDropdown.set(false);
  }

  onInput(event: Event): void {
    const el = event.target as HTMLInputElement;
    const raw = el.value;
    const caret = el.selectionStart ?? raw.length;
    const digitsBeforeCaret = this.countDigits(raw.slice(0, caret));

    // Handle paste / typing of international forms: "+XXX...", "00XXX..."
    const international = this.handleInternationalInput(raw);
    if (international) {
      const { country, formatted } = international;
      this.selected.set(country);
      this.display.set(formatted);
      el.value = formatted;
      this.placeCaretAfterDigits(el, formatted, this.countDigits(formatted));
      this.emit(formatted);
      return;
    }

    // Otherwise format the national digits under the currently selected country.
    const digits = this.extractDigits(raw);
    const formatted = this.formatNational(digits, this.selected().iso);
    this.display.set(formatted);
    el.value = formatted;
    this.placeCaretAfterDigits(el, formatted, digitsBeforeCaret);
    this.emit(formatted);
  }

  onBlur(): void {
    this.onTouched();
  }

  placeholder(): string {
    return this.selected().placeholder;
  }

  // ── Helpers ────────────────────────────────────────────────────────────
  private handleInternationalInput(raw: string): { country: CountryOption; formatted: string } | null {
    const trimmed = raw.trim();
    let normalized: string | null = null;
    if (trimmed.startsWith('+')) {
      normalized = trimmed;
    } else if (/^00\d/.test(trimmed)) {
      normalized = '+' + trimmed.slice(2);
    }
    if (!normalized) return null;

    const detector = new AsYouType();
    detector.input(normalized);
    const detected = detector.getCountry();
    if (!detected) return null;
    const country = this.countries.find(c => c.iso === detected);
    if (!country) return null;

    const national = detector.getNumber()?.nationalNumber ?? '';
    if (!national) return null;

    return { country, formatted: this.formatNational(national, country.iso) };
  }

  private formatNational(digits: string, country: CountryCode): string {
    const cleaned = this.extractDigits(digits);
    if (!cleaned) return '';
    return new AsYouType(country).input(cleaned);
  }

  private extractDigits(input: string): string {
    return input.replace(/\D+/g, '');
  }

  private countDigits(input: string): number {
    let n = 0;
    for (let i = 0; i < input.length; i++) {
      const c = input.charCodeAt(i);
      if (c >= 48 && c <= 57) n++;
    }
    return n;
  }

  private placeCaretAfterDigits(el: HTMLInputElement, text: string, digitCount: number): void {
    if (digitCount <= 0) {
      try { el.setSelectionRange(0, 0); } catch { /* unsupported in some browsers */ }
      return;
    }
    let seen = 0;
    let pos = text.length;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (c >= 48 && c <= 57) {
        seen++;
        if (seen === digitCount) { pos = i + 1; break; }
      }
    }
    try { el.setSelectionRange(pos, pos); } catch { /* unsupported in some browsers */ }
  }

  private emit(displayValue: string): void {
    const canonical = toCanonicalPhone(displayValue, this.selected().iso);
    this.onChange(canonical ?? '');
  }
}
