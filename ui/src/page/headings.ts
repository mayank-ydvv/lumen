/** The page's headings, drawn over the lines where the shell printed its prompt and the
 * command: number, command and time. The lines below stay in the terminal as they are. */

import type { BlockState } from '../blocks/blockModel';
import { formatDuration } from '../blocks/blockText';

/** Pixels from the pane's left edge. */
export interface PageGeometry {
  /** The line beside the output, and where headings start. */
  rule: number;
  /** The terminal's first column. */
  text: number;
}

export const WIDE: PageGeometry = { rule: 64, text: 80 };
export const NARROW: PageGeometry = { rule: 38, text: 52 };

/** Empty lines the shell's hooks print above a prompt (`LUMEN_SI_GAP`). */
export const GAP_ROWS = 2;
/** The command moves up this much from its line, away from the output below. */
const LIFT = 6;
/** Room kept for the time on the right. */
const LABEL = 130;
const BIG = 16;

export interface Heading {
  number: number;
  state: BlockState;
  /** Pixels from the top of the pane; may be negative. */
  top: number;
  rows: number;
  /** `null` when the shell didn't say what ran: its own line then stays visible. */
  command: string | null;
  /** The time, or how it failed. */
  label: string;
  /** Where the number goes, if not on the command's line: pixels from the heading's top. */
  numberTop?: number;
}

/** `0.1 s`, `3.2 s`, then as elsewhere. */
const pageTime = (ms: number): string =>
  ms < 10_000 ? `${Math.max(0.1, ms / 1000).toFixed(1)} s` : formatDuration(ms);

/** How a command ended, for the right side of its heading. */
export function headingLabel(state: BlockState, exit: number | null, ms: number | null): string {
  if (state === 'running') return 'Running';
  const time = ms === null ? '' : pageTime(ms);
  if (state !== 'failed') return time;
  // 128 + SIGINT: the person pressed Ctrl+C.
  return exit === 130 ? `Stopped after ${time}` : `Failed after ${time}`;
}

/** Where the command goes inside a heading of `rows` lines. */
export function commandBox(rows: number, rowHeight: number): { top: number; height: number } {
  const gap = rows > GAP_ROWS ? GAP_ROWS : 0;
  return { top: gap * rowHeight - (gap > 0 ? LIFT : 0), height: (rows - gap) * rowHeight };
}

/** Whether a command is short enough for the large size: one line, clear of the time. */
export const fitsLarge = (command: string, width: number): boolean =>
  !command.includes('\n') && command.length * BIG * 0.6 <= width - LABEL;

const INK: Record<BlockState, string> = {
  running: 'text-accent',
  ok: 'text-ok',
  failed: 'text-danger font-semibold',
  unknown: 'text-fg-muted',
};

export interface HeadingFrame extends PageGeometry {
  rowHeight: number;
  /** Width of the terminal's lines. */
  width: number;
  background: string;
  fontFamily: string;
  fontSize: number;
}

interface Drawn {
  root: HTMLDivElement;
  number: HTMLSpanElement;
  program: HTMLSpanElement;
  rest: Text;
  command: HTMLDivElement;
  label: HTMLSpanElement;
  key: string;
}

export class Headings {
  private readonly pool: Drawn[] = [];
  private readonly prompt: Drawn;

  constructor(private readonly layer: HTMLElement) {
    this.prompt = this.create();
  }

  /** Places one heading per block in view, and the cover over the current prompt. O(headings);
   * the DOM is touched only where something changed. */
  draw(headings: readonly Heading[], prompt: Heading | null, frame: HeadingFrame): void {
    headings.forEach((heading, i) => {
      fill((this.pool[i] ??= this.create()), heading, frame, false);
    });
    for (const spare of this.pool.slice(headings.length)) spare.root.hidden = true;
    if (prompt) fill(this.prompt, prompt, frame, true);
    else this.prompt.root.hidden = true;
  }

  private create(): Drawn {
    const root = document.createElement('div');
    root.className = 'absolute inset-x-0 overflow-hidden';
    root.dataset.testid = 'heading';
    root.hidden = true;
    const number = document.createElement('span');
    const command = document.createElement('div');
    command.className = 'absolute overflow-hidden break-all whitespace-pre-wrap text-fg';
    const program = document.createElement('span');
    program.className = 'text-accent';
    const rest = document.createTextNode('');
    command.append(program, rest);
    const label = document.createElement('span');
    root.append(number, command, label);
    this.layer.append(root);
    return { root, number, program, rest, command, label, key: '' };
  }
}

function fill(el: Drawn, h: Heading, frame: HeadingFrame, isPrompt: boolean): void {
  const { root, number, command, label } = el;
  root.hidden = false;
  root.style.top = `${String(h.top)}px`;
  const key = JSON.stringify([{ ...h, top: 0 }, frame]);
  if (key === el.key) return;
  el.key = key;
  const box = commandBox(h.rows, frame.rowHeight);
  const px = (n: number) => `${String(n)}px`;
  root.style.height = px(h.rows * frame.rowHeight);
  // The input line reaches further down than the prompt it covers.
  root.style.overflow = isPrompt ? 'visible' : 'hidden';
  // Without the command's text the shell's own line shows through.
  root.style.background = h.command === null ? 'transparent' : frame.background;
  const line = {
    top: px(box.top),
    lineHeight: px(frame.rowHeight),
    height: px(frame.rowHeight),
  };
  number.textContent = String(h.number);
  number.className = `absolute left-0 text-right font-mono text-[13px] tabular-nums ${isPrompt ? 'font-semibold text-accent' : INK[h.state]}`;
  Object.assign(number.style, line, { width: px(frame.rule - 18) });
  if (h.numberTop !== undefined) number.style.top = px(h.numberTop);
  const text = h.command ?? '';
  const [program = ''] = /^\s*\S*/.exec(text) ?? [];
  el.program.textContent = program;
  el.rest.data = text.slice(program.length);
  const large = fitsLarge(text, frame.width);
  Object.assign(command.style, {
    top: px(box.top),
    height: px(box.height),
    left: px(frame.rule),
    right: px(large ? LABEL : 36),
    lineHeight: px(frame.rowHeight),
    fontFamily: frame.fontFamily,
    fontSize: px(large ? BIG : frame.fontSize),
    fontWeight: '700',
  });
  label.textContent = h.label;
  label.className = `absolute right-9 font-ui text-[12.5px] tabular-nums ${h.state === 'failed' ? 'font-semibold text-danger' : h.state === 'running' ? 'text-accent' : 'text-fg-muted'}`;
  // A long first line keeps the row to itself; the time then sits above it.
  const beside = fitsLarge(text.split('\n', 1)[0] ?? '', frame.width);
  Object.assign(label.style, line, beside ? {} : { top: px(box.top - frame.rowHeight) });
}
