import { PhonePipe } from './phone.pipe';

describe('PhonePipe', () => {
  const pipe = new PhonePipe();

  it('formate un E.164 SN en international lisible', () => {
    expect(pipe.transform('+221771234567')).toBe('+221 77 123 45 67');
  });

  it('formate un E.164 GN en international lisible', () => {
    expect(pipe.transform('+224622123456')).toBe('+224 622 12 34 56');
  });

  it('retourne la valeur d\'origine si non parsable', () => {
    expect(pipe.transform('pas-un-numero')).toBe('pas-un-numero');
  });

  it('retourne une chaîne vide pour null/undefined/vide', () => {
    expect(pipe.transform(null)).toBe('');
    expect(pipe.transform(undefined)).toBe('');
    expect(pipe.transform('')).toBe('');
  });
});
