import { create } from 'zustand';
import type { HoverPart } from '../input/editor';
import {
  commandExplain,
  type CommandExplanation,
  type ExplainedPart,
  type Skill,
} from '../ipc/learn';
import { noteLines, type NoteLine } from '../page/notes';
import { useSettings } from '../store/settings';

/** The command shown in the explanation card. */
export interface Explained {
  /** The core's id of its pane, which says what shell it is for. */
  pane: number;
  command: string;
}

export const useExplain = create<{ open: Explained | null }>()(() => ({ open: null }));

/** Shown when a command can't be put at the prompt. */
export const NOT_INSERTED =
  'The command can’t go there now. Either something is still running, or something was typed at the shell’s own prompt; Ctrl+C there clears that.';

/** Until the person chooses, hints are as for Intermediate. */
export const skill = (): Skill => useSettings.getState().settings.skill ?? 'intermediate';

/** Answers kept: the commands in view, and what is being typed. */
const KEPT = 60;
const answers = new Map<string, Promise<CommandExplanation | null>>();

/** Explains a command. The pointer, the cursor and the margin ask about the same text many
 * times, so the last answers are kept. */
export function explained(pane: number, command: string): Promise<CommandExplanation | null> {
  const key = `${String(pane)} ${command}`;
  const known = answers.get(key);
  if (known) {
    answers.delete(key); // to the end: used last
    answers.set(key, known);
    return known;
  }
  const found = commandExplain(pane, command).catch((err: unknown) => {
    console.warn('[lumen] no explanation:', err);
    answers.delete(key);
    return null;
  });
  answers.set(key, found);
  const oldest = answers.keys().next();
  if (answers.size > KEPT && oldest.done !== true) answers.delete(oldest.value);
  return found;
}

/** The smallest part around the character at `at`: parts can lie inside each other. O(n). */
export function partAt(parts: readonly ExplainedPart[], at: number): ExplainedPart | null {
  let best: ExplainedPart | null = null;
  for (const part of parts) {
    if (part.start > at) break; // in order of their start
    if (at < part.end && (!best || part.end - part.start <= best.end - best.start)) best = part;
  }
  return best;
}

/** An example ready to edit: `{{…}}` marks what to fill in. */
export const fillable = (example: string): string => example.replace(/\{\{(.*?)\}\}/g, '$1');

/** The tooltip for the part under the pointer in the input box. */
export async function hoverPart(pane: number, text: string, at: number): Promise<HoverPart | null> {
  if (skill() === 'pro') return null;
  const found = await explained(pane, text);
  const part = found && partAt(found.parts, at);
  if (!part) return null;
  const dom = document.createElement('div');
  dom.className = 'lumen-part';
  const title = document.createElement('div');
  title.className = 'lumen-part-title';
  title.textContent = part.title;
  const about = document.createElement('div');
  about.className = part.known ? 'lumen-part-about' : 'lumen-part-about lumen-part-unknown';
  about.append(
    ...part.about.split('`').map((bit, i) => {
      if (i % 2 === 0) return bit;
      const code = document.createElement('code');
      code.textContent = bit;
      return code;
    }),
  );
  dom.append(title, about);
  return { start: part.start, end: part.end, dom };
}

interface Typing {
  command: string;
  lines: NoteLine[];
  /** The cursor. */
  at: number;
}

/** What is being typed in each pane's input box: the part at the cursor, for the context bar,
 * and notes on all of it, for the margin (Beginner only). */
export const useCursorPart = create<{
  parts: Record<string, ExplainedPart | null>;
  lines: Record<string, Typing | null>;
}>()(() => ({ parts: {}, lines: {} }));

const HINT_MS = 150;
const timers = new Map<string, ReturnType<typeof setTimeout>>();

/** The cursor moved. Looks once typing pauses, so key presses never wait for it. */
export function noteCursor(paneId: string, pane: number, text: string, at: number): void {
  clearTimeout(timers.get(paneId));
  const set = (part: ExplainedPart | null, note: Typing | null) => {
    const { parts, lines } = useCursorPart.getState();
    if (part === null && note === null && !parts[paneId] && !lines[paneId]) return;
    useCursorPart.setState({
      parts: { ...parts, [paneId]: part },
      lines: { ...lines, [paneId]: note },
    });
  };
  if (skill() !== 'beginner' || text.trim() === '') {
    timers.delete(paneId);
    set(null, null);
    return;
  }
  const timer = setTimeout(() => {
    void explained(pane, text).then((found) => {
      if (timers.get(paneId) !== timer) return; // moved on meanwhile
      // The part before the cursor is the one being typed.
      set(
        found && (partAt(found.parts, at - 1) ?? partAt(found.parts, at)),
        found && { command: text, lines: noteLines(found.parts), at },
      );
    });
  }, HINT_MS);
  timers.set(paneId, timer);
}

/** The pane is gone. */
export function forgetCursor(paneId: string): void {
  clearTimeout(timers.get(paneId));
  timers.delete(paneId);
  const without = <T>(of: Record<string, T>) =>
    Object.fromEntries(Object.entries(of).filter(([id]) => id !== paneId));
  const { parts, lines } = useCursorPart.getState();
  useCursorPart.setState({ parts: without(parts), lines: without(lines) });
}
