/**
 * Pane layout as a binary tree. Leaves are panes; a split divides its rectangle between
 * two children at `ratio`. All operations are pure and O(n) in the number of nodes.
 */

/** `row`: children side by side (vertical divider). `column`: stacked (horizontal divider). */
export type SplitDir = 'row' | 'column';
export type Direction = 'left' | 'right' | 'up' | 'down';

export interface Leaf {
  kind: 'leaf';
  id: string;
}

export interface Split {
  kind: 'split';
  id: string;
  dir: SplitDir;
  /** Share of the first child, kept within [MIN_RATIO, 1 - MIN_RATIO]. */
  ratio: number;
  a: PaneNode;
  b: PaneNode;
}

export type PaneNode = Leaf | Split;

/** Rectangle as fractions of the tab's area (0..1). */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const MIN_RATIO = 0.1;

export const leaf = (id: string): Leaf => ({ kind: 'leaf', id });

export function clampRatio(ratio: number): number {
  return Math.min(1 - MIN_RATIO, Math.max(MIN_RATIO, ratio));
}

/** Pane ids in reading order (depth first, a before b). */
export function leaves(node: PaneNode): string[] {
  return node.kind === 'leaf' ? [node.id] : [...leaves(node.a), ...leaves(node.b)];
}

export function contains(node: PaneNode, paneId: string): boolean {
  return node.kind === 'leaf'
    ? node.id === paneId
    : contains(node.a, paneId) || contains(node.b, paneId);
}

/** Replaces pane `target` with a split of it and `newId` (new pane after/below it). */
export function splitPane(
  node: PaneNode,
  target: string,
  dir: SplitDir,
  newId: string,
  splitId: string,
): PaneNode {
  if (node.kind === 'leaf') {
    return node.id === target
      ? { kind: 'split', id: splitId, dir, ratio: 0.5, a: node, b: leaf(newId) }
      : node;
  }
  const a = splitPane(node.a, target, dir, newId, splitId);
  const b = a === node.a ? splitPane(node.b, target, dir, newId, splitId) : node.b;
  return a === node.a && b === node.b ? node : { ...node, a, b };
}

/** Removes a pane; its sibling takes the parent split's place. `undefined` if none remain. */
export function removePane(node: PaneNode, target: string): PaneNode | undefined {
  if (node.kind === 'leaf') return node.id === target ? undefined : node;
  const a = removePane(node.a, target);
  if (a === undefined) return node.b;
  const b = removePane(node.b, target);
  if (b === undefined) return node.a;
  return a === node.a && b === node.b ? node : { ...node, a, b };
}

export function setRatio(node: PaneNode, splitId: string, ratio: number): PaneNode {
  if (node.kind === 'leaf') return node;
  if (node.id === splitId) return { ...node, ratio: clampRatio(ratio) };
  const a = setRatio(node.a, splitId, ratio);
  const b = a === node.a ? setRatio(node.b, splitId, ratio) : node.b;
  return a === node.a && b === node.b ? node : { ...node, a, b };
}

export interface Divider {
  splitId: string;
  dir: SplitDir;
  /** The split's whole rectangle; dragging maps the pointer into it. */
  area: Rect;
  /** Position of the divider line as a fraction of the tab area (x for row, y for column). */
  at: number;
}

export interface Layout {
  panes: { id: string; rect: Rect }[];
  dividers: Divider[];
}

/** Rectangles for every pane and divider. O(n). */
export function layout(node: PaneNode, rect: Rect = { x: 0, y: 0, w: 1, h: 1 }): Layout {
  if (node.kind === 'leaf') return { panes: [{ id: node.id, rect }], dividers: [] };
  const { ratio } = node;
  const [ra, rb, at]: [Rect, Rect, number] =
    node.dir === 'row'
      ? [
          { ...rect, w: rect.w * ratio },
          { ...rect, x: rect.x + rect.w * ratio, w: rect.w * (1 - ratio) },
          rect.x + rect.w * ratio,
        ]
      : [
          { ...rect, h: rect.h * ratio },
          { ...rect, y: rect.y + rect.h * ratio, h: rect.h * (1 - ratio) },
          rect.y + rect.h * ratio,
        ];
  const la = layout(node.a, ra);
  const lb = layout(node.b, rb);
  return {
    panes: [...la.panes, ...lb.panes],
    dividers: [{ splitId: node.id, dir: node.dir, area: rect, at }, ...la.dividers, ...lb.dividers],
  };
}

const EPS = 1e-6;

/** Length of the overlap of [a0, a1] and [b0, b1]. */
function overlap(a0: number, a1: number, b0: number, b1: number): number {
  return Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
}

/**
 * The pane next to `from` in `dir`: among panes whose near edge touches or lies beyond
 * `from`'s edge and that overlap it on the other axis, the closest one, ties broken by
 * the larger overlap. O(n).
 */
export function neighbour(node: PaneNode, from: string, dir: Direction): string | undefined {
  const { panes } = layout(node);
  const src = panes.find((p) => p.id === from)?.rect;
  if (!src) return undefined;
  let best: { id: string; distance: number; shared: number } | undefined;
  for (const { id, rect } of panes) {
    if (id === from) continue;
    let distance: number;
    let shared: number;
    switch (dir) {
      case 'left':
        distance = src.x - (rect.x + rect.w);
        shared = overlap(src.y, src.y + src.h, rect.y, rect.y + rect.h);
        break;
      case 'right':
        distance = rect.x - (src.x + src.w);
        shared = overlap(src.y, src.y + src.h, rect.y, rect.y + rect.h);
        break;
      case 'up':
        distance = src.y - (rect.y + rect.h);
        shared = overlap(src.x, src.x + src.w, rect.x, rect.x + rect.w);
        break;
      case 'down':
        distance = rect.y - (src.y + src.h);
        shared = overlap(src.x, src.x + src.w, rect.x, rect.x + rect.w);
        break;
    }
    if (distance < -EPS || shared <= EPS) continue;
    if (
      !best ||
      distance < best.distance - EPS ||
      (Math.abs(distance - best.distance) <= EPS && shared > best.shared)
    ) {
      best = { id, distance, shared };
    }
  }
  return best?.id;
}
