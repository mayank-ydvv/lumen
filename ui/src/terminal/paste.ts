/**
 * Paste safety. A paste with several lines runs each line as a command the moment it
 * lands, unless the shell has bracketed paste on (then nothing runs until Enter). Lumen
 * asks first in that case, and never lets pasted text end a bracketed paste early.
 */

/** Paste brackets inside pasted text would let it "type" Enter itself; they are removed. O(n). */
export function sanitizePaste(text: string): string {
  return text.replaceAll('\x1b[200~', '').replaceAll('\x1b[201~', '');
}

/** The lines a paste will produce (CRLF/CR normalised; one trailing newline ignored). O(n). */
export function pasteLines(text: string): string[] {
  return text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n');
}

export interface PasteContext {
  /** The program asked for bracketed paste (modern bash, zsh, fish, PowerShell): lines don't run on their own. */
  bracketed: boolean;
  /** A full-screen program (vim, less) has the screen: it handles pastes itself. */
  altScreen: boolean;
}

/** Whether to ask before pasting: several lines that would each run immediately. */
export function needsPasteWarning(text: string, ctx: PasteContext): boolean {
  return !ctx.bracketed && !ctx.altScreen && pasteLines(text).length > 1;
}

/** Joins the lines into one command: trimmed, blank lines dropped, `\` continuations merged. O(n). */
export function asOneLine(text: string): string {
  return pasteLines(text)
    .map((line) => line.trim().replace(/\s*\\$/, ''))
    .filter((line) => line !== '')
    .join(' ');
}
