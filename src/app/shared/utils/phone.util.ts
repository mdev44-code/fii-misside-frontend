import { AbstractControl, ValidationErrors, ValidatorFn } from '@angular/forms';
import { parsePhoneNumberFromString, CountryCode } from 'libphonenumber-js/min';

// À garder alignées sur PHONE_ALLOWED_REGIONS / PHONE_DEFAULT_REGION côté backend.
export const PHONE_ALLOWED_COUNTRIES: readonly CountryCode[] = ['SN', 'GN'] as const;
export const PHONE_DEFAULT_COUNTRY: CountryCode = 'SN';

function cleanInput(value: string): string {
  return value.replace(/[\s\u00A0\-.()]/g, '');
}

/**
 * Normalise un numéro saisi vers son format E.164 (ex. "+221776833333").
 * Retourne null si le numéro est invalide ou si le pays n'est pas autorisé.
 */
export function toCanonicalPhone(
  input: string | null | undefined,
  defaultCountry: CountryCode = PHONE_DEFAULT_COUNTRY,
): string | null {
  if (!input) return null;
  const cleaned = cleanInput(String(input));
  if (!cleaned) return null;

  const parsed = parsePhoneNumberFromString(cleaned, defaultCountry);
  if (!parsed || !parsed.isValid()) return null;
  if (!parsed.country || !PHONE_ALLOWED_COUNTRIES.includes(parsed.country)) return null;

  return parsed.number;
}

/**
 * Format international lisible (ex. "+221 77 123 45 67").
 * Retourne la valeur d'origine si non parsable.
 */
export function formatPhoneDisplay(e164: string | null | undefined): string {
  if (!e164) return '';
  const parsed = parsePhoneNumberFromString(String(e164));
  if (!parsed || !parsed.isValid()) return String(e164);
  return parsed.formatInternational();
}

/**
 * Validateur réutilisable : la valeur est valide si elle normalise vers E.164
 * dans un pays autorisé. La valeur vide laisse passer (utilise Validators.required).
 */
export function phoneValidator(defaultCountry: CountryCode = PHONE_DEFAULT_COUNTRY): ValidatorFn {
  return (control: AbstractControl): ValidationErrors | null => {
    const raw = control.value;
    if (raw === null || raw === undefined || String(raw).trim() === '') return null;
    return toCanonicalPhone(String(raw), defaultCountry) ? null : { phoneInvalid: true };
  };
}
