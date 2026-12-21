/** The history list's rows (day headings between commands) and its virtual window. Pure. */

import type { HistoryItem } from '../ipc/history';

export type Row =
  { kind: 'day'; label: string } | { kind: 'item'; item: HistoryItem; index: number };

const DAY_MS = 86_400_000;

function startOfDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** "Today", "Yesterday", a weekday within the last week, else a date. */
export function dayLabel(ms: number, now: number): string {
  const days = Math.round((startOfDay(now) - startOfDay(ms)) / DAY_MS);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  const date = new Date(ms);
  if (days < 7) return date.toLocaleDateString(undefined, { weekday: 'long' });
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  return date.toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
}

/** Items (newest first) with a heading where the day changes. `index` is the item's
 * position in `items`, for selection. O(n). */
export function historyRows(items: readonly HistoryItem[], now: number): Row[] {
  const rows: Row[] = [];
  let day = '';
  items.forEach((item, index) => {
    const label = dayLabel(item.startedAt, now);
    if (label !== day) {
      rows.push({ kind: 'day', label });
      day = label;
    }
    rows.push({ kind: 'item', item, index });
  });
  return rows;
}

/** The rows to render for a fixed row height: those in view plus `overscan` on each side.
 * O(1). */
export function visibleRange(
  scrollTop: number,
  viewport: number,
  rowHeight: number,
  count: number,
  overscan = 8,
): { start: number; end: number } {
  const first = Math.floor(scrollTop / rowHeight);
  const last = Math.ceil((scrollTop + viewport) / rowHeight);
  return { start: Math.max(0, first - overscan), end: Math.min(count, last + overscan) };
}

/** A folder for a narrow column: its last two parts, `…/` before them when there are more. */
export function shortFolder(path: string | null): string {
  if (path === null || path === '') return '';
  const parts = path.split(/[\\/]/).filter((p) => p !== '');
  if (parts.length <= 2) return path;
  return `…/${parts.slice(-2).join('/')}`;
}
