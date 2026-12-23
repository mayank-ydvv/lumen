/**
 * A pane's command blocks, built from its shell events. Pure: the caller makes the line
 * markers (xterm `IMarker`s in the app, plain objects in tests) and owns their lifetime.
 */

import type { ShellEvent } from '../ipc/pty';

/** A position that follows its line as the buffer scrolls; `line` is -1 once trimmed. */
export interface LineMarker {
  readonly line: number;
  readonly isDisposed: boolean;
  dispose(): void;
}

/** Where the cursor was when a mark arrived. */
export interface At<M extends LineMarker> {
  marker: M;
  /** Cursor column. */
  x: number;
}

export interface Block<M extends LineMarker> {
  id: number;
  /** The command line; `null` when the shell marked it without its text (leading space). */
  command: string | null;
  /** The command line was cut short by the hooks or the marker limit. */
  truncated: boolean;
  /** The folder it ran in, as last reported. */
  cwd: string | null;
  /** Where its prompt started (absent when the prompt mark was missed). */
  prompt: M | null;
  /** Column where its prompt started: not 0 after output without a line break. */
  promptX: number;
  /** Where the user started typing. */
  input: At<M> | null;
  /** Where its output starts. */
  output: M;
  /** Its output started at a real line (not while a full-screen program had the screen). */
  placed: boolean;
  /** Where its output ended; `null` while running. */
  end: At<M> | null;
  startedAt: number;
  endedAt: number | null;
  /** Exit status; `null` while running or when unknown. */
  exit: number | null;
}

export type BlockState = 'running' | 'ok' | 'failed' | 'unknown';

export function blockState(block: Block<LineMarker>): BlockState {
  if (block.end === null) return 'running';
  if (block.exit === null) return 'unknown';
  return block.exit === 0 ? 'ok' : 'failed';
}

/** First line of a block still in the buffer: its prompt, else where typing or output
 * started, else the top of the buffer when only its start has scrolled out of the
 * scrollback (more output than the buffer holds). -1 when all of it is gone. */
export function startLine(block: Block<LineMarker>): number {
  for (const m of [block.prompt, block.input?.marker, block.output]) {
    if (m && !m.isDisposed && m.line >= 0) return m.line;
  }
  return block.placed && !block.end?.marker.isDisposed ? 0 : -1;
}

// A bracketed paste, whole.
// eslint-disable-next-line no-control-regex
const PASTE = /\x1b\[200~[^]*?\x1b\[201~/g;

/** Most blocks kept per pane; older ones are dropped with their markers. */
export const MAX_BLOCKS = 2000;

export class BlockModel<M extends LineMarker> {
  readonly blocks: Block<M>[] = [];
  /** The prompt being shown now, before any command was typed at it. */
  prompt: { start: M | null; startX: number; input: At<M> | null } | null = null;
  /** Something was typed at this prompt (even if the cursor went back since). */
  private typed = false;
  /** The line at the last prompt is over (Enter, Ctrl+C, a command ran), so the next prompt
   * is a new one. Without this it is the same prompt drawn again: shells repeat their marks
   * after a resize or Ctrl+L, with whatever was typed still there. */
  private lineOver = true;
  /** Counts new prompts, not redraws. */
  promptId = 0;
  /** New prompts since the last command ended. */
  promptsSinceEnd = 0;
  cwd: string | null = null;
  /** The Python virtual environment the shell is in. */
  venv: string | null = null;
  /** Any mark has arrived: the hooks work in this pane. */
  seenMark = false;
  private nextId = 1;
  private submitted: string | null = null;

  /** The number the next command gets. */
  get nextNumber(): number {
    return this.nextId;
  }

  /** The block still running, if any. */
  get running(): Block<M> | undefined {
    const last = this.blocks.at(-1);
    return last?.end === null ? last : undefined;
  }

  /**
   * Applies one event. `at` makes a marker at the cursor (called only when one is needed).
   * O(1) amortised; trimmed-off blocks are dropped as they are found at the front.
   */
  apply(event: ShellEvent, at: () => At<M>, now: number): void {
    const kind = event.kind;
    this.seenMark = true;
    switch (kind.kind) {
      case 'promptStart': {
        this.finish(at, null, now);
        this.dropPrompt();
        const { marker, x } = at();
        this.prompt = { start: marker, startX: x, input: null };
        break;
      }
      case 'inputStart': {
        if (this.lineOver) {
          this.lineOver = false;
          this.typed = false;
          this.promptId++;
          this.promptsSinceEnd++;
        }
        const mark = at();
        if (this.prompt?.input) this.prompt.input.marker.dispose();
        if (this.prompt) this.prompt.input = mark;
        else this.prompt = { start: null, startX: 0, input: mark };
        break;
      }
      case 'commandStart': {
        this.finish(at, null, now);
        this.lineOver = true;
        const output = at().marker;
        this.blocks.push({
          id: this.nextId++,
          command: this.wholeCommand(kind.command),
          truncated: kind.truncated,
          cwd: this.cwd,
          prompt: this.prompt?.start ?? null,
          promptX: this.prompt?.startX ?? 0,
          input: this.prompt?.input ?? null,
          output,
          placed: !output.isDisposed,
          end: null,
          startedAt: now,
          endedAt: null,
          exit: null,
        });
        this.prompt = null;
        this.trim();
        break;
      }
      case 'commandEnd':
        this.finish(at, kind.exit, now);
        break;
      case 'cwd':
        this.cwd = kind.path;
        break;
      case 'context':
        this.venv = kind.venv;
        break;
    }
  }

  /** Commands of an earlier run of Lumen, whose output was written back before the shell
   * started. Numbers go on from there. */
  restore(blocks: readonly Block<M>[]): void {
    this.blocks.push(...blocks);
    this.nextId = (blocks.at(-1)?.id ?? 0) + 1;
    this.promptsSinceEnd = 1; // the last one didn't just end
  }

  /** Keystrokes went to the shell. */
  noteTyped(data: string): void {
    if (data === '\f') return; // Ctrl+L only draws again
    this.typed = true;
    // Enter, Ctrl+J and Ctrl+C end the line; what is in a bracketed paste doesn't.
    // eslint-disable-next-line no-control-regex
    if (/[\r\n\x03]/.test(data.replace(PASTE, ''))) this.lineOver = true;
  }

  /** The input box sent Ctrl+C at an empty prompt: a prompt after it is a new one, but some
   * shells (fish) stay where they are. */
  noteCancelled(): void {
    this.lineOver = true;
  }

  /** The input box is about to run `text`. bash runs pasted lines one by one and reports only
   * the first, so the next command gets its whole text from here. */
  noteSubmitted(text: string): void {
    this.submitted = text;
  }

  /** Keys reached the shell at this prompt. */
  get typedAtPrompt(): boolean {
    return this.typed;
  }

  /** At an empty prompt: a prompt is shown, nothing was typed at it since (moving the
   * cursor back with Home or Ctrl+A doesn't count as empty), the cursor is where input
   * starts, and no command runs. Re-run is offered only then. */
  atEmptyPrompt(cursorLine: number, cursorX: number): boolean {
    const input = this.prompt?.input;
    return (
      !this.typed &&
      input !== undefined &&
      input !== null &&
      !input.marker.isDisposed &&
      input.marker.line === cursorLine &&
      input.x === cursorX
    );
  }

  dispose(): void {
    for (const block of this.blocks.splice(0)) disposeBlock(block);
    this.dropPrompt();
  }

  /** Ends the running block, if any, at a marker of its own (`at` is called only then). */
  private finish(at: () => At<M>, exit: number | null, now: number): void {
    const run = this.running;
    if (!run) return;
    run.end = at();
    run.exit = exit;
    run.endedAt = now;
    this.lineOver = true;
    this.promptsSinceEnd = 0;
  }

  private wholeCommand(reported: string | null): string | null {
    const sent = this.submitted;
    this.submitted = null;
    return reported !== null && sent?.startsWith(`${reported}\n`) === true ? sent : reported;
  }

  private dropPrompt(): void {
    this.prompt?.start?.dispose();
    this.prompt?.input?.marker.dispose();
    this.prompt = null;
  }

  /** Drops blocks scrolled out of the buffer, and the oldest beyond {@link MAX_BLOCKS}. */
  private trim(): void {
    let drop = Math.max(0, this.blocks.length - MAX_BLOCKS);
    while (drop < this.blocks.length && isGone(this.blocks[drop])) drop++;
    for (const block of this.blocks.splice(0, drop)) disposeBlock(block);
  }
}

function isGone(block: Block<LineMarker> | undefined): boolean {
  return block !== undefined && startLine(block) < 0;
}

function disposeBlock(block: Block<LineMarker>): void {
  block.prompt?.dispose();
  block.input?.marker.dispose();
  block.output.dispose();
  block.end?.marker.dispose();
}
