import { TreasuryOperationKind, TreasuryOperationMonth } from '../../shared/models';

// ─── Parsing dates ───────────────────────────────────────────────────────────
// Le backend peut renvoyer un timestamp sans fuseau. Dans ce cas, le traiter
// comme UTC (ajout de 'Z'). Sinon, utilisation directe du constructeur Date.
export function parseServerDate(iso: string): Date {
  if (/Z$|[+-]\d{2}:?\d{2}$/.test(iso)) return new Date(iso);
  return new Date(iso + 'Z');
}

// ─── Groupement par date (jours calendaires locaux) ─────────────────────────
function daysBetween(op: Date, now: Date): number {
  const a = new Date(op.getFullYear(), op.getMonth(), op.getDate()).getTime();
  const b = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return Math.floor((b - a) / 86400000);
}

function monthsBetween(op: Date, now: Date): number {
  let m = (now.getFullYear() - op.getFullYear()) * 12
        + (now.getMonth() - op.getMonth());
  if (now.getDate() < op.getDate()) m -= 1;
  return m;
}

export function groupLabel(op: Date, now: Date = new Date()): string {
  const d = daysBetween(op, now);
  if (d <= 0) return "Aujourd'hui";
  if (d === 1) return 'Hier';
  if (d <= 6) return 'Cette semaine';
  if (d <= 13) return 'Il y a 1 semaine';
  if (d <= 20) return 'Il y a 2 semaines';
  if (d <= 29) return 'Il y a 3 semaines';
  const months = Math.max(1, monthsBetween(op, now));
  if (months < 12) return `Il y a ${months} mois`;
  const years = Math.floor(months / 12);
  return years === 1 ? 'Il y a 1 an' : `Il y a ${years} ans`;
}

// ─── Mois abrégé / long en français ──────────────────────────────────────────
function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function monthShort(month: number, year?: number): string {
  const d = new Date(year ?? 2000, month - 1, 1);
  return cap(d.toLocaleDateString('fr-FR', { month: 'short' }));
}

export function monthLong(month: number, year: number): string {
  const d = new Date(year, month - 1, 1);
  return cap(d.toLocaleDateString('fr-FR', { month: 'long' })) + ' ' + year;
}

// ─── Mois pour une carte d'arriérés ──────────────────────────────────────────
// "Sept., Oct., Nov. 2026" ; "Déc. 2026, Janv. 2027" ;
// > 3 consécutifs : "Juin → Nov. 2026 (6 mois)"
export function formatMonthsLine(months: TreasuryOperationMonth[]): string {
  if (!months || months.length === 0) return '';
  const sorted = [...months].sort(
    (a, b) => a.year - b.year || a.month - b.month,
  );
  const consecutive = sorted.every((m, i, arr) => {
    if (i === 0) return true;
    const prev = arr[i - 1];
    const prevIdx = prev.year * 12 + (prev.month - 1);
    const curIdx = m.year * 12 + (m.month - 1);
    return curIdx === prevIdx + 1;
  });

  if (consecutive && sorted.length > 3) {
    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    const label = first.year === last.year
      ? `${monthShort(first.month)} → ${monthShort(last.month)} ${last.year}`
      : `${monthShort(first.month)} ${first.year} → ${monthShort(last.month)} ${last.year}`;
    return `${label} (${sorted.length} mois)`;
  }

  const singleYear = sorted.every(m => m.year === sorted[0].year);
  if (singleYear) {
    return sorted.map(m => monthShort(m.month)).join(', ')
      + ' ' + sorted[0].year;
  }
  return sorted.map(m => `${monthShort(m.month)} ${m.year}`).join(', ');
}

// ─── Format date + heure ────────────────────────────────────────────────────
export function cardDateTime(iso: string): string {
  const d = parseServerDate(iso);
  const date = d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
  const time = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  return `${date} · ${time}`;
}

export function fullDateTime(iso: string): string {
  const d = parseServerDate(iso);
  const date = d.toLocaleDateString('fr-FR', {
    day: 'numeric', month: 'long', year: 'numeric',
  });
  const time = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  return `${date} à ${time}`;
}

// ─── Titre et libellé par type ──────────────────────────────────────────────
export function familyTitle(name: string | null | undefined): string {
  if (!name) return 'Famille';
  const t = name.trim();
  return /^famille\b/i.test(t) ? t : `Famille ${t}`;
}

export function memberOrDeleted(name: string | null | undefined): string {
  return name && name.trim() ? name.trim() : 'Membre supprimé';
}

export function typeLabel(kind: TreasuryOperationKind): string {
  switch (kind) {
    case 'deposit': return 'Dépôt';
    case 'family':  return 'Dépôt familial';
    case 'arrears': return 'Arriéré';
    case 'expense': return 'Dépense';
    case 'init':    return 'Initialisation';
  }
}

export function amountSign(kind: TreasuryOperationKind): '+' | '−' | '' {
  if (kind === 'expense') return '−';
  if (kind === 'init')    return '';
  return '+';
}

// ─── Icônes et couleurs par type ────────────────────────────────────────────
export interface KindLook {
  color: string;
  tint:  string;
  icon:  string;
}

export const KIND_LOOK: Record<TreasuryOperationKind, KindLook> = {
  deposit: {
    color: '#237044',
    tint:  'rgba(35,112,68,0.12)',
    icon:  'M17 7L7 17M7 9v8h8',
  },
  family: {
    color: '#237044',
    tint:  'rgba(35,112,68,0.12)',
    icon:  'M17 7L7 17M7 9v8h8',
  },
  expense: {
    color: '#dc2626',
    tint:  'rgba(220,38,38,0.09)',
    icon:  'M7 17L17 7M9 7h8v8',
  },
  arrears: {
    color: '#c2410c',
    tint:  'rgba(194,65,12,0.11)',
    icon:  'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M12 7v5l3 2',
  },
  init: {
    color: '#55665a',
    tint:  'rgba(107,125,111,0.14)',
    icon:  'M20 11a8 8 0 1 0-2 6M20 5v6h-6',
  },
};
