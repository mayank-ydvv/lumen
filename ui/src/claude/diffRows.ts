import type { Chunk, FileDiff } from '../ipc/agent';

/** A stretch of lines in one column. A number is `null` when
 * it isn't known. */
export interface Lines {
  numbers: (number | null)[];
  /** Ends with empty lines when the other side is longer. */
  text: string[];
  /** How many of them are real. */
  count: number;
}

export type Row =
  | { kind: 'skipped'; lines: number }
  | { kind: 'same'; left: Lines; right: Lines }
  | { kind: 'part'; part: number; left: Lines; right: Lines };

const lines = (first: number, text: string[], height = text.length): Lines => {
  const empty = Array.from({ length: height - text.length }, () => null);
  return {
    numbers: [...text.map((_, i) => (first === 0 ? null : first + i)), ...empty],
    text: [...text, ...empty.map(() => '')],
    count: text.length,
  };
};

/** How many lines come and go without the refused parts. O(chunks). */
export function accepted(
  diff: FileDiff,
  refused?: ReadonlySet<number>,
): { added: number; removed: number } {
  let { added, removed } = diff;
  for (const chunk of diff.chunks) {
    if (chunk.type !== 'part' || !refused?.has(chunk.part)) continue;
    added -= chunk.added.length;
    removed -= chunk.removed.length;
  }
  return { added, removed };
}

/** The chunks as rows. With `level`, both sides of a part get the same height, so that two
 * columns stay next to each other. O(lines). */
export function rows(chunks: readonly Chunk[], level: boolean): Row[] {
  return chunks.map((chunk) => {
    if (chunk.type === 'skipped') return { kind: 'skipped', lines: chunk.lines };
    if (chunk.type === 'same') {
      const left = lines(chunk.old, chunk.lines);
      return { kind: 'same', left, right: lines(chunk.new, chunk.lines) };
    }
    const { part, old, removed, added } = chunk;
    const height = level ? Math.max(removed.length, added.length) : undefined;
    const right = lines(chunk.new, added, height);
    return { kind: 'part', part, left: lines(old, removed, height), right };
  });
}
