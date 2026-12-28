import {
  AfterViewInit, Component, ElementRef, HostListener, OnDestroy,
  computed, effect, inject, input, output, signal, untracked, viewChild,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { catchError, of } from 'rxjs';
import { ApiService } from '../../../../core/services/api.service';
import {
  TreasuryOperationDetail, TreasuryOperationKind, TreasuryOperationLine,
} from '../../../../shared/models';
import { FcfaPipe } from '../../../../shared/pipes/fcfa.pipe';
import {
  amountSign, familyTitle, fullDateTime, KIND_LOOK, memberOrDeleted,
  monthLong, typeLabel,
} from '../../history-utils';

interface Row { label: string; value: string }

@Component({
  selector: 'app-operation-detail-panel',
  standalone: true,
  imports: [CommonModule, FcfaPipe],
  templateUrl: './operation-detail-panel.component.html',
  styleUrl: './operation-detail-panel.component.scss',
})
export class OperationDetailPanelComponent implements AfterViewInit, OnDestroy {
  private api = inject(ApiService);

  // Input : id de l'opération à afficher. null => panneau fermé.
  operationId = input<string | null>(null);

  // Élément qui a ouvert le panneau, utilisé pour restaurer le focus.
  trigger = input<HTMLElement | null>(null);

  // Émis lorsqu'une fermeture est demandée (×, fond, Échap).
  closed = output<void>();

  // Émis après un rechargement réussi, utile au parent (pas utilisé pour le
  // moment mais laissé pour extensibilité).
  reloaded = output<void>();

  loading = signal(false);
  error   = signal(false);
  detail  = signal<TreasuryOperationDetail | null>(null);

  private requestToken = 0;
  private previousBodyOverflow = '';
  private previousOverscroll = '';

  panel = viewChild<ElementRef<HTMLElement>>('panel');

  constructor() {
    // Charge le détail dès qu'un id est fourni ; ignore les réponses en
    // retard via un token croissant. Seul `operationId` est tracé ; toutes
    // les écritures de signaux (reset + load) sont isolées dans untracked().
    effect(() => {
      const id = this.operationId();
      untracked(() => {
        if (!id) {
          this.detail.set(null);
          this.error.set(false);
          this.loading.set(false);
          this.requestToken++;
          return;
        }
        this.load(id);
      });
    }, { allowSignalWrites: true });

    // Bloque / restaure le défilement du body quand le panneau est ouvert.
    effect(() => {
      const open = !!this.operationId();
      if (open) this.lockScroll();
      else this.unlockScroll();
    });
  }

  ngAfterViewInit(): void { /* focus géré après ouverture */ }

  ngOnDestroy(): void {
    this.unlockScroll();
    this.restoreFocus();
  }

  @HostListener('document:keydown.escape')
  onEscape() {
    if (this.operationId()) this.requestClose();
  }

  onBackdropClick() { this.requestClose(); }
  onCloseClick()    { this.requestClose(); }

  retry() {
    const id = this.operationId();
    if (id) this.load(id);
  }

  private load(id: string) {
    this.loading.set(true);
    this.error.set(false);
    this.detail.set(null);
    const token = ++this.requestToken;

    this.api.get<TreasuryOperationDetail>(`/treasury/operations/${id}`)
      .pipe(catchError(() => of(null as TreasuryOperationDetail | null)))
      .subscribe(res => {
        if (token !== this.requestToken) return; // réponse en retard
        if (!res) {
          this.error.set(true);
          this.loading.set(false);
          return;
        }
        this.detail.set(res);
        this.loading.set(false);
        this.reloaded.emit();
        queueMicrotask(() => this.focusPanel());
      });
  }

  private requestClose() {
    this.restoreFocus();
    this.closed.emit();
  }

  private focusPanel() {
    const panelEl = this.panel()?.nativeElement;
    if (!panelEl) return;
    const closeBtn = panelEl.querySelector<HTMLElement>('[data-close-btn]');
    (closeBtn ?? panelEl).focus();
  }

  private restoreFocus() {
    const t = this.trigger();
    if (t && typeof t.focus === 'function') t.focus();
  }

  private lockScroll() {
    const body = document.body;
    this.previousBodyOverflow = body.style.overflow;
    this.previousOverscroll = body.style.overscrollBehavior;
    body.style.overflow = 'hidden';
    body.style.overscrollBehavior = 'contain';
  }

  private unlockScroll() {
    document.body.style.overflow = this.previousBodyOverflow || '';
    document.body.style.overscrollBehavior = this.previousOverscroll || '';
  }

  // ── Dérivés d'affichage ────────────────────────────────────────────────
  readonly titleLabel = computed(() => {
    const d = this.detail(); if (!d) return '';
    return typeLabel(d.kind);
  });

  readonly look = computed(() => {
    const d = this.detail(); if (!d) return KIND_LOOK.init;
    return KIND_LOOK[d.kind];
  });

  readonly amountDisplay = computed(() => {
    const d = this.detail(); if (!d) return '';
    return amountSign(d.kind);
  });

  readonly fullWhen = computed(() => {
    const d = this.detail(); if (!d) return '';
    return fullDateTime(d.performed_at);
  });

  readonly linesTitle = computed(() => {
    const d = this.detail(); if (!d) return '';
    if (d.kind === 'arrears') return 'Mois réglés';
    if (d.kind === 'family') {
      const n = d.member_count ?? d.lines.length;
      return `${n} membre${n > 1 ? 's' : ''} concerné${n > 1 ? 's' : ''}`;
    }
    return '';
  });

  readonly showLines = computed(() => {
    const d = this.detail(); if (!d) return false;
    return (d.kind === 'arrears' || d.kind === 'family')
      && Array.isArray(d.lines) && d.lines.length > 0;
  });

  readonly displayLines = computed<{ label: string; amount: number }[]>(() => {
    const d = this.detail(); if (!d) return [];
    return d.lines.map(l => ({ label: this.lineLabel(d.kind, l), amount: l.amount }));
  });

  private lineLabel(kind: TreasuryOperationKind, l: TreasuryOperationLine): string {
    if (kind === 'arrears') {
      if (l.month && l.year) return monthLong(l.month, l.year);
      return 'Mois non précisé';
    }
    if (kind === 'family') {
      return memberOrDeleted(l.member_name);
    }
    if (l.member_name) return l.member_name;
    if (l.month && l.year) return monthLong(l.month, l.year);
    return '—';
  }

  readonly rows = computed<Row[]>(() => {
    const d = this.detail(); if (!d) return [];
    const r: Row[] = [];
    if (d.kind === 'deposit' || d.kind === 'arrears') {
      r.push({ label: 'Membre', value: memberOrDeleted(d.member_name) });
    }
    if (d.kind === 'family') {
      r.push({ label: 'Famille', value: familyTitle(d.family_name).replace(/^Famille\s+/i, '') });
    }
    // Mois (hors arriérés où les lignes montrent déjà les mois).
    if ((d.kind === 'deposit' || d.kind === 'family') && d.months && d.months.length > 0) {
      const months = [...d.months].sort(
        (a, b) => a.year - b.year || a.month - b.month,
      );
      const label = months.length === 1
        ? monthLong(months[0].month, months[0].year)
        : months.map(m => monthLong(m.month, m.year)).join(', ');
      r.push({ label: 'Mois', value: label });
    }
    if (d.kind === 'expense' && d.description && d.description.trim()) {
      r.push({ label: 'Description', value: d.description.trim() });
    }
    if (d.note && d.note.trim()) {
      r.push({ label: d.kind === 'expense' ? 'Note' : 'Description', value: d.note.trim() });
    }
    if (d.performed_by_name) {
      r.push({ label: 'Enregistré par', value: d.performed_by_name });
    }
    if (d.balance_before !== null && d.balance_before !== undefined) {
      r.push({ label: 'Solde avant', value: this.fcfa(d.balance_before) });
    }
    if (d.balance_after !== null && d.balance_after !== undefined) {
      r.push({ label: 'Solde après', value: this.fcfa(d.balance_after) });
    }
    if (d.reference) {
      r.push({ label: 'Référence', value: d.reference });
    }
    return r;
  });

  private fcfa(v: number): string {
    return new Intl.NumberFormat('fr-FR', {
      style: 'decimal',
      maximumFractionDigits: 0,
    }).format(v) + ' FCFA';
  }

  // Piège à Tab : garde le focus dans le panneau.
  @HostListener('keydown.tab', ['$event'])
  @HostListener('keydown.shift.tab', ['$event'])
  onTab(ev: KeyboardEvent) {
    if (!this.operationId()) return;
    const panelEl = this.panel()?.nativeElement;
    if (!panelEl) return;
    const focusables = panelEl.querySelectorAll<HTMLElement>(
      'button, [href], [tabindex]:not([tabindex="-1"])',
    );
    if (focusables.length === 0) { ev.preventDefault(); return; }
    const first = focusables[0];
    const last  = focusables[focusables.length - 1];
    const active = document.activeElement as HTMLElement | null;
    if (ev.shiftKey && (active === first || !panelEl.contains(active))) {
      last.focus(); ev.preventDefault();
    } else if (!ev.shiftKey && active === last) {
      first.focus(); ev.preventDefault();
    }
  }
}
