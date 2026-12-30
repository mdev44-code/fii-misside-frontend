import { Injectable, signal } from '@angular/core';

@Injectable({
  providedIn: 'root'
})
export class BrokenImageService {

  private readonly _broken = signal<Set<string>>(new Set());
  readonly broken = this._broken.asReadonly();

  markBroken(url: string | null | undefined): void {
    if (!url) return;
    if (this._broken().has(url)) return;
    this._broken.update(set => {
      const next = new Set(set);
      next.add(url);
      return next;
    });
  }

  isUsable(url: string | null | undefined): boolean {
    if (!url) return false;
    return !this._broken().has(url);
  }
}
