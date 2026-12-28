import {
  Component, ElementRef, OnDestroy, computed, effect, inject,
  signal, viewChild,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { catchError, of } from 'rxjs';
import { ApiService } from '../../../../core/services/api.service';
import {
  TreasuryOperation, TreasuryOperationKind, TreasuryOperationsPage,
} from '../../../../shared/models';
import { FcfaPipe } from '../../../../shared/pipes/fcfa.pipe';
import {
  amountSign, cardDateTime, familyTitle, formatMonthsLine, groupLabel,
  KIND_LOOK, memberOrDeleted,
} from '../../history-utils';
import {
  OperationDetailPanelComponent,
} from '../operation-detail-panel/operation-detail-panel.component';

type FilterKind = 'all' | 'deposit' | 'expense' | 'arrears';

interface CardVM {
  id: string;
  kind: TreasuryOperationKind;
  title: string;
  when: string;
  extra: string | null;       // Ligne arriérés "Sept., Oct., Nov. 2026"
  project: string | null;     // Badge projet (dépenses)
  amountSign: string;
  amount: number;
  color: string;
  tint: string;
  icon: string;
  typeLabel: string;
}

interface GroupVM {
  title: string;
  items: CardVM[];
}

@Component({
  selector: 'app-treasury-history',
  standalone: true,
  imports: [CommonModule, FcfaPipe, OperationDetailPanelComponent],
  templateUrl: './treasury-history.component.html',
  styleUrl: './treasury-history.component.scss',
})
export class TreasuryHistoryComponent implements OnDestroy {
  private api = inject(ApiService);

  // ── Chargement ─────────────────────────────────────────────────────────
  activeFilter = signal<FilterKind>('all');
  operations   = signal<TreasuryOperation[]>([]);
  cursor       = signal<string | null>(null);
  total        = signal<number>(0);

  firstLoading = signal(true);
  moreLoading  = signal(false);
  hasMore      = signal(true);
  error        = signal(false);

  private requestToken = 0;
  private observer?: IntersectionObserver;

  sentinel = viewChild<ElementRef<HTMLElement>>('sentinel');

  // ── Panneau de détail ───────────────────────────────────────────────────
  openId        = signal<string | null>(null);
  openTrigger   = signal<HTMLElement | null>(null);

  // ── Dérivés ─────────────────────────────────────────────────────────────
  readonly filters: { key: FilterKind; label: string; icon: string }[] = [
    { key: 'all',     label: 'Tout',     icon: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01' },
    { key: 'deposit', label: 'Dépôts',   icon: 'M17 7L7 17M7 9v8h8' },
    { key: 'expense', label: 'Dépenses', icon: 'M7 17L17 7M9 7h8v8' },
    { key: 'arrears', label: 'Arriérés', icon: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M12 7v5l3 2' },
  ];

  readonly countLabel = computed(() => {
    const n = this.total();
    return `${n} opération${n > 1 ? 's' : ''}`;
  });

  readonly groups = computed<GroupVM[]>(() => {
    const now = new Date();
    const groups: GroupVM[] = [];
    for (const op of this.operations()) {
      const vm = this.toCardVM(op);
      const title = groupLabel(new Date(this.parseDate(op.performed_at)), now);
      let g = groups[groups.length - 1];
      if (!g || g.title !== title) {
        g = { title, items: [] };
        groups.push(g);
      }
      g.items.push(vm);
    }
    return groups;
  });

  readonly emptyLabel = computed(() => {
    switch (this.activeFilter()) {
      case 'deposit': return 'Aucun dépôt enregistré.';
      case 'expense': return 'Aucune dépense enregistrée.';
      case 'arrears': return 'Aucun règlement d\'arriérés.';
      default:        return 'Aucune opération.';
    }
  });

  private observedEl: HTMLElement | null = null;

  constructor() {
    this.loadFirstPage();

    this.observer = new IntersectionObserver((entries) => {
      if (entries[0].isIntersecting) this.maybeLoadMore();
    }, { rootMargin: '600px 0px 600px 0px' });

    // (Re)attache l'observateur dès que la sentinelle entre ou sort du DOM.
    effect(() => {
      const el = this.sentinel()?.nativeElement ?? null;
      if (el === this.observedEl) return;
      if (this.observedEl) this.observer!.unobserve(this.observedEl);
      if (el) this.observer!.observe(el);
      this.observedEl = el;
    });
  }

  ngOnDestroy(): void {
    this.observer?.disconnect();
  }

  // ── Changement de filtre : reset + stale guard via token ───────────────
  setFilter(f: FilterKind) {
    if (f === this.activeFilter()) return;
    this.activeFilter.set(f);
    this.loadFirstPage();
  }

  retry() { this.loadFirstPage(); }

  private loadFirstPage() {
    const token = ++this.requestToken;
    this.firstLoading.set(true);
    this.moreLoading.set(false);
    this.error.set(false);
    this.operations.set([]);
    this.cursor.set(null);
    this.hasMore.set(true);
    this.fetch(token, null);
  }

  private maybeLoadMore() {
    if (this.firstLoading() || this.moreLoading() || !this.hasMore() || this.error()) return;
    const token = ++this.requestToken;
    this.moreLoading.set(true);
    this.fetch(token, this.cursor());
  }

  private fetch(token: number, cursor: string | null) {
    const params: Record<string, string | number> = { limit: 10 };
    if (cursor) params['cursor'] = cursor;
    if (this.activeFilter() !== 'all') params['kind'] = this.activeFilter();

    this.api.get<TreasuryOperationsPage>('/treasury/operations', params)
      .pipe(catchError(() => of(null as TreasuryOperationsPage | null)))
      .subscribe(res => {
        if (token !== this.requestToken) return; // réponse en retard ignorée
        if (!res) {
          this.error.set(true);
          this.firstLoading.set(false);
          this.moreLoading.set(false);
          this.hasMore.set(false);
          return;
        }
        // Concatène sans doublon par id (défense contre pages chevauchantes).
        const existing = this.operations();
        const seen = new Set(existing.map(o => o.id));
        const merged = cursor === null
          ? res.operations
          : existing.concat(res.operations.filter(o => !seen.has(o.id)));
        this.operations.set(merged);
        this.cursor.set(res.next_cursor ?? null);
        this.hasMore.set(!!res.next_cursor);
        this.total.set(res.total ?? merged.length);
        this.firstLoading.set(false);
        this.moreLoading.set(false);
        // Si le repère est encore visible après ce chargement, le recharger.
        queueMicrotask(() => {
          const el = this.sentinel()?.nativeElement;
          if (!el || !this.hasMore()) return;
          const r = el.getBoundingClientRect();
          const viewH = window.innerHeight || document.documentElement.clientHeight;
          if (r.top < viewH + 600 && r.bottom > -600) this.maybeLoadMore();
        });
      });
  }

  // ── Cartes ─────────────────────────────────────────────────────────────
  openDetail(id: string, event: MouseEvent) {
    const btn = event.currentTarget as HTMLElement | null;
    this.openTrigger.set(btn);
    this.openId.set(id);
  }

  closeDetail() {
    this.openId.set(null);
  }

  private toCardVM(op: TreasuryOperation): CardVM {
    const look = KIND_LOOK[op.kind];
    let title: string;
    switch (op.kind) {
      case 'deposit':
      case 'arrears': title = memberOrDeleted(op.member_name); break;
      case 'family':  title = familyTitle(op.family_name); break;
      case 'expense': title = (op.description && op.description.trim()) || 'Dépense'; break;
      case 'init':    title = 'Initialisation de la caisse'; break;
    }
    const extra = op.kind === 'arrears' && op.months && op.months.length > 0
      ? formatMonthsLine(op.months)
      : null;
    return {
      id: op.id,
      kind: op.kind,
      title,
      when: cardDateTime(op.performed_at),
      extra,
      project: op.kind === 'expense' ? op.project_title : null,
      amountSign: amountSign(op.kind),
      amount: op.amount,
      color: look.color,
      tint:  look.tint,
      icon:  look.icon,
      typeLabel: op.kind,
    };
  }

  private parseDate(iso: string): number {
    if (/Z$|[+-]\d{2}:?\d{2}$/.test(iso)) return Date.parse(iso);
    return Date.parse(iso + 'Z');
  }
}
