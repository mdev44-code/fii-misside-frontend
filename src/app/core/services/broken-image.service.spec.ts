import { TestBed } from '@angular/core/testing';

import { BrokenImageService } from './broken-image.service';

describe('BrokenImageService', () => {
  let service: BrokenImageService;

  beforeEach(() => {
    TestBed.configureTestingModule({});
    service = TestBed.inject(BrokenImageService);
  });

  it('considère une URL nulle ou vide comme inutilisable', () => {
    expect(service.isUsable(null)).toBeFalse();
    expect(service.isUsable(undefined)).toBeFalse();
    expect(service.isUsable('')).toBeFalse();
  });

  it('considère une URL valide comme utilisable', () => {
    expect(service.isUsable('https://example.com/a.png')).toBeTrue();
  });

  it('marque une URL en échec et la rend inutilisable', () => {
    const url = 'https://example.com/broken.png';
    service.markBroken(url);
    expect(service.isUsable(url)).toBeFalse();
  });

  it('laisse les autres URL utilisables après un échec', () => {
    const broken = 'https://example.com/broken.png';
    const other  = 'https://example.com/other.png';
    service.markBroken(broken);
    expect(service.isUsable(broken)).toBeFalse();
    expect(service.isUsable(other)).toBeTrue();
  });
});
