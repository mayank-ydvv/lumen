/**
 * Who gets the keys at a prompt: Lumen's input box, or the shell's own line editor.
 *
 * Two editors on one line would run glued-together text, so ownership only ever moves one
 * way: a new prompt starts undecided (keys go to the shell), may go to the box once the
 * shell's line is certainly empty, and once the shell has it, it keeps it until the next
 * new prompt. Any doubt means the shell.
 */

export type Owner = 'undecided' | 'box' | 'shell';

/** What is true right now. */
export interface PromptFacts {
  /** The box is switched on for this pane, and its code is loaded. */
  enabled: boolean;
  /** Counts new prompts (`BlockModel.promptId`); 0 before the first. */
  prompt: number;
  /** No keys reached the shell at this prompt, and the cursor is where input starts. */
  empty: boolean;
  /** Something was typed to the shell at this prompt. */
  typed: boolean;
  /** A command runs, or no prompt is shown. */
  busy: boolean;
  /** A full-screen program has the screen. */
  altScreen: boolean;
  /** Typing goes to several panes: every shell must see the keys. */
  broadcast: boolean;
  /** Columns left of the edge from where input starts. */
  room: number;
}

/** Text typed ahead shows up just after the prompt; wait this long for it. */
export const SETTLE_MS = 40;
/** The cursor may leave the input mark this long while a prompt is drawn again. */
export const REDRAW_MS = 250;
/** With less room than this on the prompt's line, the shell keeps the prompt. */
export const MIN_ROOM = 20;

export class PromptOwner {
  owner: Owner = 'shell';
  private prompt = 0;
  private since = 0;
  /** When the cursor was first seen away from the input mark. */
  private astray: number | null = null;

  /** Looks at the facts at `now` (ms); returns how long to wait before looking again, or
   * `null` when only a change matters. O(1). */
  update(f: PromptFacts, now: number): number | null {
    if (f.prompt !== this.prompt) {
      this.prompt = f.prompt;
      this.since = now;
      this.astray = null;
      this.owner = 'undecided';
    }
    if (this.owner === 'shell') return null;
    if (f.busy || f.typed || f.altScreen) {
      this.owner = 'shell';
      return null;
    }
    const possible = f.enabled && !f.broadcast && f.room >= MIN_ROOM;
    if (this.owner === 'undecided') {
      if (!possible) return null;
      const wait = this.since + SETTLE_MS - now;
      if (wait > 0) return wait;
      // Typed-ahead text moved the cursor: the shell has a line already.
      this.owner = f.empty ? 'box' : 'shell';
      return null;
    }
    if (!possible) {
      this.owner = 'shell';
      return null;
    }
    if (f.empty) {
      this.astray = null;
      return null;
    }
    this.astray ??= now;
    const wait = this.astray + REDRAW_MS - now;
    if (wait > 0) return wait;
    this.owner = 'shell';
    return null;
  }

  /** Gives this prompt to the shell for good. */
  release(): void {
    this.owner = 'shell';
  }
}

/** What a Ctrl chord the box has no use for sends to the shell: `Ctrl+C` → `\x03`. */
export function controlByte(key: string): string | null {
  const letter = key.toUpperCase();
  if (/^[A-Z@[\\\]^_]$/.test(letter)) return String.fromCharCode(letter.charCodeAt(0) & 0x1f);
  return null;
}
