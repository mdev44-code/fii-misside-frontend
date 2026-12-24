import { FormControl } from '@angular/forms';
import {
  PHONE_ALLOWED_COUNTRIES,
  PHONE_DEFAULT_COUNTRY,
  formatPhoneDisplay,
  phoneValidator,
  toCanonicalPhone,
} from './phone.util';

describe('phone util', () => {
  describe('constantes', () => {
    it('autorise SN et GN uniquement, avec SN par défaut', () => {
      expect(PHONE_DEFAULT_COUNTRY).toBe('SN');
      expect([...PHONE_ALLOWED_COUNTRIES].sort()).toEqual(['GN', 'SN']);
    });
  });

  describe('toCanonicalPhone', () => {
    it('normalise un local SN sans espaces vers +221...', () => {
      expect(toCanonicalPhone('771234567')).toBe('+221771234567');
    });

    it('normalise un local SN avec espaces', () => {
      expect(toCanonicalPhone('77 123 45 67')).toBe('+221771234567');
    });

    it('accepte les espaces insécables', () => {
      expect(toCanonicalPhone('77\u00A0123\u00A045\u00A067')).toBe('+221771234567');
    });

    it('conserve un E.164 déjà canonique', () => {
      expect(toCanonicalPhone('+221771234567')).toBe('+221771234567');
    });

    it('accepte un +224 valide', () => {
      expect(toCanonicalPhone('+224622123456')).toBe('+224622123456');
    });

    it('refuse un local sans « + » quand il ressemble à un autre pays', () => {
      // Numéro FR local sans « + » : interprété SN par défaut → invalide.
      expect(toCanonicalPhone('0612345678')).toBeNull();
    });

    it('refuse un +33 (pays non autorisé)', () => {
      expect(toCanonicalPhone('+33612345678')).toBeNull();
    });

    it('refuse une chaîne vide', () => {
      expect(toCanonicalPhone('')).toBeNull();
      expect(toCanonicalPhone(null)).toBeNull();
      expect(toCanonicalPhone(undefined)).toBeNull();
    });

    it('refuse des lettres', () => {
      expect(toCanonicalPhone('abcdefg')).toBeNull();
    });

    it('nettoie tirets, points, parenthèses', () => {
      expect(toCanonicalPhone('(77) 123-45.67')).toBe('+221771234567');
    });
  });

  describe('formatPhoneDisplay', () => {
    it('formate un E.164 SN en international lisible', () => {
      expect(formatPhoneDisplay('+221771234567')).toBe('+221 77 123 45 67');
    });

    it('retourne la valeur d\'origine si non parsable', () => {
      expect(formatPhoneDisplay('pas-un-numero')).toBe('pas-un-numero');
    });

    it('retourne une chaîne vide pour null/undefined', () => {
      expect(formatPhoneDisplay(null)).toBe('');
      expect(formatPhoneDisplay(undefined)).toBe('');
    });
  });

  describe('phoneValidator', () => {
    it('laisse passer une valeur vide (gérée par required)', () => {
      const ctrl = new FormControl('');
      expect(phoneValidator()(ctrl)).toBeNull();
    });

    it('accepte un numéro SN valide', () => {
      const ctrl = new FormControl('77 123 45 67');
      expect(phoneValidator()(ctrl)).toBeNull();
    });

    it('rejette un numéro invalide', () => {
      const ctrl = new FormControl('+33612345678');
      expect(phoneValidator()(ctrl)).toEqual({ phoneInvalid: true });
    });

    it('utilise le pays par défaut fourni', () => {
      const ctrl = new FormControl('622123456');
      expect(phoneValidator('GN')(ctrl)).toBeNull();
      expect(phoneValidator('SN')(ctrl)).toEqual({ phoneInvalid: true });
    });
  });
});
