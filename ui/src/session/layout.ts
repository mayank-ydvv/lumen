/**
 * The saved shape of the workspace (tabs and pane trees), versioned so a future Lumen
 * can still read it. Pure functions: what to save, and the state to rebuild from it.
 */
import { clampRatio, contains, leaves, type PaneNode } from '../layout/tree';
import type { PaneInfo, Tab, TabsState } from '../store/tabs';

export interface SavedLayout {
  v: 1;
  activeIndex: number;
  tabs: { root: PaneNode; focusedPaneId: string; zoomed: boolean }[];
  /** Profile or shell id per pane, for panes that had one. */
  profiles: Record<string, string>;
}

/** The layout to save. O(panes). */
export function snapshotLayout(s: TabsState): SavedLayout {
  const profiles: Record<string, string> = {};
  for (const [id, info] of Object.entries(s.panes)) {
    if (info.profile !== undefined) profiles[id] = info.profile;
  }
  return {
    v: 1,
    activeIndex: Math.max(
      0,
      s.tabs.findIndex((t) => t.id === s.activeId),
    ),
    tabs: s.tabs.map(({ root, focusedPaneId, zoomed }) => ({ root, focusedPaneId, zoomed })),
    profiles,
  };
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

/** The commands saved for each pane next to the layout, still to be checked. */
export function savedBlocks(json: string): Record<string, unknown> {
  const data = JSON.parse(json) as unknown;
  return isObject(data) && isObject(data.blocks) ? data.blocks : {};
}

/** Checks a tree read from disk; ratios are clamped. `undefined` if it is not a tree.
 * Depth is capped so a corrupt file can't overflow the stack. */
function parseNode(v: unknown, depth = 0): PaneNode | undefined {
  if (!isObject(v) || typeof v.id !== 'string' || depth > 64) return undefined;
  if (v.kind === 'leaf') return { kind: 'leaf', id: v.id };
  if (v.kind !== 'split' || (v.dir !== 'row' && v.dir !== 'column')) return undefined;
  if (typeof v.ratio !== 'number' || !Number.isFinite(v.ratio)) return undefined;
  const a = parseNode(v.a, depth + 1);
  const b = parseNode(v.b, depth + 1);
  return a && b
    ? { kind: 'split', id: v.id, dir: v.dir, ratio: clampRatio(v.ratio), a, b }
    : undefined;
}

/** Highest number used in an id like `pane-12`. */
function idNumber(id: string): number {
  const n = Number(/-(\d+)$/.exec(id)?.[1]);
  return Number.isFinite(n) ? n : 0;
}

function nodeIds(node: PaneNode): string[] {
  return node.kind === 'leaf' ? [node.id] : [node.id, ...nodeIds(node.a), ...nodeIds(node.b)];
}

/**
 * Rebuilds the workspace from saved JSON. Returns `undefined` for anything unreadable,
 * empty, from an unknown version, or with duplicate pane ids — Lumen then starts fresh.
 */
export function restoreLayout(json: string): TabsState | undefined {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return undefined;
  }
  if (!isObject(data) || data.v !== 1 || !Array.isArray(data.tabs)) return undefined;
  const profiles = isObject(data.profiles) ? data.profiles : {};

  const tabs: Tab[] = [];
  const panes: Record<string, PaneInfo> = {};
  const seen = new Set<string>();
  let maxId = 0;
  for (const saved of data.tabs as unknown[]) {
    if (!isObject(saved)) return undefined;
    const root = parseNode(saved.root);
    if (!root) return undefined;
    for (const id of nodeIds(root)) {
      if (seen.has(id)) return undefined;
      seen.add(id);
      maxId = Math.max(maxId, idNumber(id));
    }
    const ids = leaves(root);
    const focused =
      typeof saved.focusedPaneId === 'string' && contains(root, saved.focusedPaneId)
        ? saved.focusedPaneId
        : (ids[0] ?? '');
    for (const id of ids) {
      const profile = profiles[id];
      panes[id] = typeof profile === 'string' ? { profile } : {};
    }
    tabs.push({
      id: '',
      root,
      focusedPaneId: focused,
      zoomed: saved.zoomed === true && ids.length > 1,
    });
  }
  if (tabs.length === 0) return undefined;

  // Tab ids are new; pane and split ids are kept, so numbering continues after the largest.
  let next = maxId + 1;
  for (const tab of tabs) tab.id = `tab-${String(next++)}`;
  const activeIndex = typeof data.activeIndex === 'number' ? data.activeIndex : 0;
  return {
    tabs,
    activeId: (tabs[activeIndex] ?? tabs[0])?.id,
    panes,
    nextId: next,
  };
}
