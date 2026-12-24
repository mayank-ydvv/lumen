/** What the margin says about a command, and where each note goes. */
import type { ExplainedPart } from '../ipc/learn';

/** Height of a line of a note, in pixels. */
export const LINE = 19;
const GAP = 12;

export interface NoteLine {
  /** What it is about, such as `git commit` or `-m`. */
  name: string;
  about: string;
  /** Where it is in the command. */
  start: number;
  end: number;
}

/** Text from the tldr pages that is of no use beside a command. */
const plain = (about: string): string =>
  about
    .replace(/\s*Some subcommands such as .*? have their own usage documentation\./, '')
    .replace(/^This command is an alias of /, 'The same as ')
    .replace(/\(The [^)]*''[^)]*\)\s*/, '')
    .trim();

/** The parts worth a note: each program (or its subcommand, which says more), its options and
 * where output goes. What Lumen doesn't know is left out. O(n) in the parts. */
export function noteLines(parts: readonly ExplainedPart[]): NoteLine[] {
  const lines: NoteLine[] = [];
  let program: NoteLine | null = null;
  for (const { kind, title, about, known, start, end } of parts) {
    if (!known) {
      if (kind === 'program') program = null;
      continue;
    }
    const line = { name: title, about: plain(about), start, end };
    if (kind === 'subcommand' && program) {
      Object.assign(program, { ...line, start: program.start });
    } else if (kind === 'program' || kind === 'subcommand') {
      lines.push((program = line));
    } else if (kind === 'flag') {
      // Several options in one word come as one line each: "`-l`: long format".
      for (const text of line.about.split('\n')) {
        const [, name, rest] = /^`([^`]+)`: (.*)$/.exec(text) ?? [];
        lines.push({ ...line, name: name ?? title, about: rest ?? text });
      }
    } else if (kind === 'shell' && /[<>]/.test(title)) {
      lines.push(line);
    }
  }
  return lines.filter((l) => l.about !== '');
}

/** With a full stop, unless it ends a sentence already. */
export const sentence = (text: string): string => (/[.!?:]$/.test(text) ? text : `${text}.`);

/** The notes on one line: what the command does, then what its options add. */
export const noteText = (lines: readonly NoteLine[]): string =>
  lines
    .map(({ name, about }, i) => sentence(i === 0 ? about : `${name}: ${about}`))
    .join(' ')
    .replaceAll('`', '');

export interface NoteBox {
  /** Where it belongs: the top of its command. */
  anchor: number;
  /** Its height when nothing is cut. */
  natural: number;
  /** How far it may be cut: a note with a fix not at all, others to a few lines. */
  least: number;
}

/** Tops and heights for notes in order of their commands, within `height`. Notes never
 * overlap. One that finds no room gets height 0; the newest win. O(n). */
export function placeNotes(
  notes: readonly NoteBox[],
  height: number,
): { top: number; height: number }[] {
  const least = notes.map((n) => Math.min(n.natural, n.least));
  const tops: number[] = [];
  let free = 0;
  notes.forEach((n, i) => {
    const top = Math.max(n.anchor, free);
    tops.push(top);
    free = top + (least[i] ?? 0) + GAP;
  });
  let end = height;
  for (let i = notes.length - 1; i >= 0; i--) {
    const top = Math.min(tops[i] ?? 0, end - (least[i] ?? 0));
    tops[i] = top;
    end = top - GAP;
  }
  return notes.map((n, i) => {
    const top = tops[i] ?? 0;
    const room = (i + 1 < notes.length ? (tops[i + 1] ?? 0) - GAP : height) - top;
    if (top < 0) return { top, height: 0 };
    // Only whole lines are shown.
    return { top, height: n.natural <= room ? n.natural : Math.floor(room / LINE) * LINE };
  });
}
