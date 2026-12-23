import { describe, expect, it } from 'vitest';
import {
  type PaneNode,
  clampRatio,
  contains,
  layout,
  leaf,
  leaves,
  neighbour,
  removePane,
  setRatio,
  splitPane,
} from './tree';

// p1 | (p2 / p3): p1 on the left, p2 above p3 on the right.
const t1 = splitPane(leaf('p1'), 'p1', 'row', 'p2', 's1');
const t2 = splitPane(t1, 'p2', 'column', 'p3', 's2');

describe('splitPane / removePane', () => {
  it('splits a leaf into the old pane and a new one after it', () => {
    expect(leaves(t2)).toEqual(['p1', 'p2', 'p3']);
    expect(t2).toMatchObject({ kind: 'split', dir: 'row', a: { id: 'p1' }, b: { dir: 'column' } });
  });

  it('leaves untouched subtrees shared (structural sharing)', () => {
    const t3 = splitPane(t2, 'p3', 'row', 'p4', 's3');
    expect(t3.kind === 'split' && t2.kind === 'split' && t3.a === t2.a).toBe(true);
    expect(splitPane(t2, 'missing', 'row', 'x', 'y')).toBe(t2);
  });

  it('removing a pane collapses its parent into the sibling', () => {
    const r = removePane(t2, 'p2');
    expect(r && leaves(r)).toEqual(['p1', 'p3']);
    expect(r).toMatchObject({
      kind: 'split',
      id: 's1',
      a: { id: 'p1' },
      b: { kind: 'leaf', id: 'p3' },
    });
    expect(removePane(leaf('p1'), 'p1')).toBeUndefined();
    expect(removePane(t2, 'missing')).toBe(t2);
  });
});

describe('layout', () => {
  it('gives each pane its share and places dividers', () => {
    const { panes, dividers } = layout(setRatio(t2, 's1', 0.25));
    expect(panes).toEqual([
      { id: 'p1', rect: { x: 0, y: 0, w: 0.25, h: 1 } },
      { id: 'p2', rect: { x: 0.25, y: 0, w: 0.75, h: 0.5 } },
      { id: 'p3', rect: { x: 0.25, y: 0.5, w: 0.75, h: 0.5 } },
    ]);
    expect(dividers.map((d) => [d.splitId, d.dir, d.at])).toEqual([
      ['s1', 'row', 0.25],
      ['s2', 'column', 0.5],
    ]);
  });

  it('clamps ratios so no pane can vanish', () => {
    expect(clampRatio(0)).toBe(0.1);
    expect(clampRatio(2)).toBe(0.9);
  });
});

describe('neighbour', () => {
  it('moves between adjacent panes', () => {
    expect(neighbour(t2, 'p1', 'right')).toBe('p2');
    expect(neighbour(t2, 'p2', 'down')).toBe('p3');
    expect(neighbour(t2, 'p3', 'up')).toBe('p2');
    expect(neighbour(t2, 'p3', 'left')).toBe('p1');
    expect(neighbour(t2, 'p1', 'left')).toBeUndefined();
    expect(neighbour(t2, 'p2', 'up')).toBeUndefined();
  });
});

/** Deterministic PRNG (mulberry32) so the property test is reproducible. */
function rng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('random split/close/resize sequences', () => {
  it('keep the tree valid: unique leaves, rectangles tile the area exactly', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const random = rng(seed);
      let tree: PaneNode = leaf('p0');
      let next = 1;
      for (let step = 0; step < 40; step++) {
        const ids = leaves(tree);
        const pick = ids[Math.floor(random() * ids.length)] ?? 'p0';
        const roll = random();
        if (roll < 0.5) {
          tree = splitPane(
            tree,
            pick,
            random() < 0.5 ? 'row' : 'column',
            `p${String(next)}`,
            `s${String(next)}`,
          );
          next++;
        } else if (roll < 0.8) {
          if (ids.length > 1) tree = removePane(tree, pick) ?? tree;
        } else {
          const splits = layout(tree).dividers;
          const d = splits[Math.floor(random() * splits.length)];
          if (d) tree = setRatio(tree, d.splitId, random());
        }
        const ids2 = leaves(tree);
        expect(new Set(ids2).size).toBe(ids2.length);
        for (const id of ids2) expect(contains(tree, id)).toBe(true);
        const area = layout(tree).panes.reduce((sum, p) => sum + p.rect.w * p.rect.h, 0);
        expect(area).toBeCloseTo(1, 9);
        for (const id of ids2) {
          for (const dir of ['left', 'right', 'up', 'down'] as const) {
            const n = neighbour(tree, id, dir);
            if (n !== undefined) expect(ids2).toContain(n);
          }
        }
      }
    }
    // Many checks: about a second, but several on a busy computer.
  }, 30_000);
});
