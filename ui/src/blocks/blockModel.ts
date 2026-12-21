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
  /** Where the user started typing. */
  input: At<M> | null;
  /** Where its output starts. */
  output: M;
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

/** First line of a block still in the buffer (its prompt, else where typing or output
 * started); -1 when all of it has been trimmed or cleared. */
export function startLine(block: Block<LineMarker>): number {
  for (const m of [block.prompt, block.input?.marker, block.output]) {
    if (m && !m.isDisposed && m.line >= 0) return m.line;
  }
  return -1;
}

/** Most blocks kept per pane; older ones are dropped with their markers. */
export const MAX_BLOCKS = 2000;

export class BlockModel<M extends LineMarker> {
  readonly blocks: Block<M>[] = [];
  /** The prompt being shown now, before any command was typed at it. */
  prompt: { start: M | null; input: At<M> | null } | null = null;
  cwd: string | null = null;
  /** Any mark has arrived: the hooks work in this pane. */
  seenMark = false;
  private nextId = 1;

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
        this.prompt = { start: at().marker, input: null };
        break;
      }
      case 'inputStart': {
        const mark = at();
        if (this.prompt?.input) this.prompt.input.marker.dispose();
        if (this.prompt) this.prompt.input = mark;
        else this.prompt = { start: null, input: mark };
        break;
      }
      case 'commandStart': {
        this.finish(at, null, now);
        const output = at().marker;
        this.blocks.push({
          id: this.nextId++,
          command: kind.command,
          truncated: kind.truncated,
          cwd: this.cwd,
          prompt: this.prompt?.start ?? null,
          input: this.prompt?.input ?? null,
          output,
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
        break;
    }
  }

  /** At an empty prompt: a prompt is shown, nothing was typed at it (the cursor is still
   * where input starts), and no command runs. Re-run is offered only then. */
  atEmptyPrompt(cursorLine: number, cursorX: number): boolean {
    const input = this.prompt?.input;
    return (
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
  }

  private dropPrompt(): void {
    this.prompt?.start?.dispose();
    this.prompt?.input?.marker.dispose();
    this.prompt = null;
  }

  /** Drops blocks scrolled out of the buffer, and the oldest beyond {@link MAX_BLOCKS}. */
  private trim(): void {
    let drop = Math.max(0, this.blocks.length - MAX_BLOCKS);
    while (drop < this.blocks.length && this.blocks[drop]?.output.isDisposed) drop++;
    for (const block of this.blocks.splice(0, drop)) disposeBlock(block);
  }
}

function disposeBlock(block: Block<LineMarker>): void {
  block.prompt?.dispose();
  block.input?.marker.dispose();
  block.output.dispose();
  block.end?.marker.dispose();
}
