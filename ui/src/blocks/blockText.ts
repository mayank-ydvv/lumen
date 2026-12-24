/** Text taken from blocks: the output in the buffer, Markdown to share, and the bytes for
 * Re-run. Pure, so it is tested without a terminal. */

import { sanitizePaste } from '../terminal/paste';

/** One buffer line, as xterm's `IBufferLine` gives it. */
export interface TextLine {
  readonly isWrapped: boolean;
  translateToString(trimRight?: boolean, startColumn?: number, endColumn?: number): string;
}

/**
 * Lines `from` to `to` (inclusive) as text: a wrapped line continues the one before it
 * instead of starting a new line. O(total characters).
 */
export function linesText(
  getLine: (y: number) => TextLine | undefined,
  from: number,
  to: number,
): string {
  let out = '';
  const start = Math.max(0, from);
  for (let y = start; y <= to; y++) {
    const line = getLine(y);
    if (!line) break;
    if (y > start && !line.isWrapped) out += '\n';
    out += line.translateToString(true);
  }
  return out.replace(/\n+$/, '');
}

/** A prompt longer than this many lines is shown from its end. */
const PROMPT_LINES = 6;

/**
 * The shell's prompt as one line of text: from line `top` to where typing starts, without what
 * a right-side prompt prints behind that. O(columns), as the number of lines is capped.
 */
export function promptText(
  getLine: (y: number) => TextLine | undefined,
  top: number,
  input: { line: number; x: number },
): string {
  let out = '';
  for (let y = Math.max(0, top, input.line - PROMPT_LINES + 1); y <= input.line; y++) {
    const line = getLine(y);
    if (!line) continue;
    const text =
      y < input.line ? line.translateToString(true) : line.translateToString(false, 0, input.x);
    out += (line.isWrapped ? '' : ' ') + text;
  }
  return out.replace(/\s+/g, ' ').trim();
}

/** A command block as Markdown, fenced so backticks in the output can't close it early. O(n). */
export function shareMarkdown(command: string | null, output: string, exit: number | null): string {
  const longest = Math.max(
    0,
    ...[...`${command ?? ''}\n${output}`.matchAll(/`+/g)].map((m) => m[0].length),
  );
  const fence = '`'.repeat(Math.max(3, longest + 1));
  const body = [command === null ? null : `$ ${command}`, output === '' ? null : output]
    .filter((part) => part !== null)
    .join('\n');
  const status = exit !== null && exit !== 0 ? `\n\nExited with code ${String(exit)}.` : '';
  return `${fence}console\n${body}\n${fence}${status}`;
}

/** A duration the way a person reads it: `850ms`, `4.2s`, `1m 05s`, `2h 03m`. */
export function formatDuration(ms: number): string {
  if (ms < 1000) return `${String(Math.max(0, Math.round(ms)))}ms`;
  if (ms < 10_000) return `${(ms / 1000).toFixed(1)}s`;
  const s = Math.floor(ms / 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  if (s < 60) return `${String(s)}s`;
  if (s < 3600) return `${String(Math.floor(s / 60))}m ${pad(s % 60)}s`;
  return `${String(Math.floor(s / 3600))}h ${pad(Math.floor(s / 60) % 60)}m`;
}

// Replies xterm sends on its own: cursor position, device attributes and status, focus,
// SGR mouse reports.
// eslint-disable-next-line no-control-regex
const REPORTS = /^(?:\x1b\[[?>]?[\d;]*[Rcn]|\x1b\[[IO]|\x1b\[<[\d;]+[Mm])+$/;

/** Whether input to the shell came from the person (keys, paste) rather than being one of
 * the terminal's automatic replies. O(n). */
export function isTyping(data: string): boolean {
  return !REPORTS.test(data);
}

// Control characters other than tab and newline: they could be keystrokes (Ctrl+C, Esc…).
// eslint-disable-next-line no-control-regex
const CONTROL = /[\x00-\x08\x0b-\x1f\x7f\x80-\x9f]/;

/**
 * The bytes that type `command` at the prompt, or `null` when typing it back isn't safe:
 * it holds control characters, or a newline or tab the shell would act on (run a line,
 * complete a word) because it has no bracketed paste. With bracketed paste the text
 * always goes as one paste. Add `\r` to run it. O(n).
 */
export function typedCommand(command: string, bracketed: boolean): string | null {
  if (CONTROL.test(command)) return null;
  const text = command.replace(/\r?\n/g, '\r');
  if (bracketed) {
    // Leading spaces are typed, not pasted: they keep a command out of history, and fish
    // drops them from a paste.
    const rest = text.replace(/^ +/, '');
    const spaces = text.slice(0, text.length - rest.length);
    return `${spaces}\x1b[200~${sanitizePaste(rest)}\x1b[201~`;
  }
  return /[\r\t]/.test(text) ? null : text;
}
