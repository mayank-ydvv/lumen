import type { SearchHit } from '../ipc/bindings';
import type { FindOptions } from '../terminal/find';

/** A run of a result line, marked when it is part of a match. */
export interface Segment {
  text: string;
  match: boolean;
}

/**
 * Splits `line` into matching and non-matching runs for highlighting. Mirrors the core's
 * matching closely enough for display; a regex JavaScript can't parse just isn't highlighted.
 * O(n) in the line length.
 */
export function highlight(line: string, query: string, options: FindOptions): Segment[] {
  if (query === '') return [{ text: line, match: false }];
  let re: RegExp;
  try {
    const body = options.regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const word = options.wholeWord ? `\\b(?:${body})\\b` : body;
    re = new RegExp(word, options.caseSensitive ? 'gu' : 'giu');
  } catch {
    return [{ text: line, match: false }];
  }
  const out: Segment[] = [];
  let at = 0;
  for (const m of line.matchAll(re)) {
    if (m[0] === '') continue;
    if (m.index > at) out.push({ text: line.slice(at, m.index), match: false });
    out.push({ text: m[0], match: true });
    at = m.index + m[0].length;
  }
  if (at < line.length) out.push({ text: line.slice(at), match: false });
  return out;
}

/** Where a pane lives in the workspace, for grouping results under a heading. */
export interface PanePlace {
  tabId: string;
  tabIndex: number;
  tabLabel: string;
  paneId: string;
  /** 1-based position among the tab's panes, shown when a tab has several. */
  paneNumber: number;
  paneCount: number;
}

export interface ResultGroup {
  place: PanePlace;
  hits: SearchHit[];
}

/** Groups hits by pane in tab order; hits from panes no longer open are dropped. O(n log n). */
export function groupHits(
  hits: SearchHit[],
  placeOf: (ptyPane: number) => PanePlace | undefined,
): ResultGroup[] {
  const groups = new Map<string, ResultGroup>();
  for (const hit of hits) {
    const place = placeOf(hit.pane);
    if (!place) continue;
    let group = groups.get(place.paneId);
    if (!group) {
      group = { place, hits: [] };
      groups.set(place.paneId, group);
    }
    group.hits.push(hit);
  }
  return [...groups.values()].sort(
    (a, b) => a.place.tabIndex - b.place.tabIndex || a.place.paneNumber - b.place.paneNumber,
  );
}
