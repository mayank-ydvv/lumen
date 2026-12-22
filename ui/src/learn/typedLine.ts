/** Reads the command typed at the shell's own prompt off the screen, for the danger shield.
 * It is only looked at, never stored. */

import type { IBuffer } from '@xterm/xterm';

/** What zsh, bash and PowerShell put before the second and later lines of a command. */
const MORE =
  /^(?:(?:quote|dquote|bquote|heredoc|cmdand|cmdor|pipe|cmdsubst|mathsubst|braceparam|subsh|cursh|for|while|until|repeat|if|then|else|elif|do|case|select|function|array) ?)*>{1,2} ?/;

/** Keys after which the cursor may no longer be at the end: arrows, Home, Ctrl+A, Ctrl+R… */
// eslint-disable-next-line no-control-regex
export const MOVES = /[\x00-\x08\x0b\x0c\x0e-\x1f]/;

export interface Place {
  line: number;
  x: number;
}

/** The text from `input`, where typing started, to the cursor. What a shell shows after the
 * cursor is mostly a grey suggestion that doesn't run, so it is a second reading of the line,
 * only when the cursor `moved`. O(length). */
export function typedLines(buf: IBuffer, cols: number, input: Place, moved: boolean): string[] {
  const cursor = { line: buf.baseY + buf.cursorY, x: buf.cursorX };
  if (cursor.line < input.line || (cursor.line === input.line && cursor.x <= input.x && !moved)) {
    return [];
  }
  const before = read(buf, input, cursor);
  if (!moved) return [before];
  let last = cursor.line;
  while (buf.getLine(last + 1)?.isWrapped === true) last++;
  let whole = read(buf, input, { line: last, x: cols });
  // A prompt on the right side (zsh, fish) isn't part of the command.
  if (last === input.line && (buf.getLine(last)?.translateToString(true).length ?? 0) >= cols - 2) {
    whole = whole.replace(/ {2,}\S.*$/, '');
  }
  return [before, whole];
}

function read(buf: IBuffer, from: Place, to: Place): string {
  let text = '';
  for (let y = from.line; y <= to.line; y++) {
    const line = buf.getLine(y);
    if (!line) continue;
    const start = y === from.line ? from.x : 0;
    const more = buf.getLine(y + 1)?.isWrapped === true;
    const part = line.translateToString(!more, start, y === to.line ? to.x : undefined);
    if (y === from.line || line.isWrapped) text += part;
    else text += `\n${part.replace(MORE, '')}`;
  }
  return text;
}
