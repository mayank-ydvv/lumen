import { create } from 'zustand';
import type { HoverPart } from '../input/editor';
import {
  commandExplain,
  type CommandExplanation,
  type ExplainedPart,
  type Skill,
} from '../ipc/learn';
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

let last: { key: string; found: Promise<CommandExplanation | null> } | undefined;

/** Explains a command; the pointer and the cursor ask about the same text many times, so the
 * last answer is kept. */
export function explained(pane: number, command: string): Promise<CommandExplanation | null> {
  const key = `${String(pane)} ${command}`;
  if (last?.key === key) return last.found;
  const found = commandExplain(pane, command).catch((err: unknown) => {
    console.warn('[lumen] no explanation:', err);
    if (last?.key === key) last = undefined;
    return null;
  });
  last = { key, found };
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

/** The part at the cursor of each pane's input box, for the context bar (Beginner only). */
export const useCursorPart = create<{ parts: Record<string, ExplainedPart | null> }>()(() => ({
  parts: {},
}));

const HINT_MS = 150;
const timers = new Map<string, ReturnType<typeof setTimeout>>();

/** The cursor moved. Looks once typing pauses, so key presses never wait for it. */
export function noteCursor(paneId: string, pane: number, text: string, at: number): void {
  clearTimeout(timers.get(paneId));
  const set = (part: ExplainedPart | null) => {
    const { parts } = useCursorPart.getState();
    if ((parts[paneId] ?? null) !== part) {
      useCursorPart.setState({ parts: { ...parts, [paneId]: part } });
    }
  };
  if (skill() !== 'beginner' || text.trim() === '') {
    timers.delete(paneId);
    set(null);
    return;
  }
  const timer = setTimeout(() => {
    void explained(pane, text).then((found) => {
      if (timers.get(paneId) !== timer) return; // moved on meanwhile
      // The part before the cursor is the one being typed.
      set(found && (partAt(found.parts, at - 1) ?? partAt(found.parts, at)));
    });
  }, HINT_MS);
  timers.set(paneId, timer);
}

/** The pane is gone. */
export function forgetCursor(paneId: string): void {
  clearTimeout(timers.get(paneId));
  timers.delete(paneId);
  const { parts } = useCursorPart.getState();
  useCursorPart.setState({
    parts: Object.fromEntries(Object.entries(parts).filter(([id]) => id !== paneId)),
  });
}
