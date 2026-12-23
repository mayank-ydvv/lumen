/** Finding URLs and file paths in terminal text, and building a safe `cd` for a shell. */

export interface LinkMatch {
  kind: 'url' | 'path';
  /** The text as shown, including any `:line:col`. */
  text: string;
  /** UTF-16 offsets into the searched string; `end` is exclusive. */
  start: number;
  end: number;
  /** For paths: the path without `:line:col`. */
  path?: string;
  line?: number;
  col?: number;
}

const URL_RE = /\bhttps?:\/\/[^\s<>"'`{}|\\^]+/g;
// Absolute or ~/./.. paths, relative paths with a separator, or `name.ext` followed by `:line`.
const PATH_RE =
  /(?<![\w/\\.~@+-])((?:~|\.{1,2}|[A-Za-z]:)?(?:[/\\][\w.@+~-]+)+[/\\]?|[\w@+-][\w.@+-]*(?:[/\\][\w.@+~-]+)+[/\\]?|[\w@+-][\w.@+-]*\.[A-Za-z0-9]{1,10}(?=:\d))(?::(\d+)(?::(\d+))?)?/g;

const CLOSERS: Record<string, string> = { ')': '(', ']': '[', '}': '{' };

/** Drops trailing punctuation that belongs to the sentence, and unbalanced closing brackets. */
function trimUrl(url: string): string {
  let out = url;
  for (;;) {
    const last = out.at(-1) ?? '';
    const open = CLOSERS[last];
    if ('.,;:!?*'.includes(last) && last !== '') {
      out = out.slice(0, -1);
    } else if (open && out.split(open).length < out.split(last).length) {
      out = out.slice(0, -1);
    } else {
      return out;
    }
  }
}

/**
 * Every URL and path-looking token in `text`, in order. Paths are only candidates: the core
 * checks that they exist before they become links. O(n) in the text length.
 */
export function findLinks(text: string): LinkMatch[] {
  const out: LinkMatch[] = [];
  const taken: [number, number][] = [];
  for (const m of text.matchAll(URL_RE)) {
    const url = trimUrl(m[0]);
    if (url.length <= 'https://'.length) continue;
    out.push({ kind: 'url', text: url, start: m.index, end: m.index + url.length });
    taken.push([m.index, m.index + m[0].length]);
  }
  for (const m of text.matchAll(PATH_RE)) {
    const start = m.index;
    if (taken.some(([a, b]) => start < b && start + m[0].length > a)) continue;
    let path = m[1] ?? '';
    // A sentence-ending dot is not part of the path (`see src/a.ts.`), but `..` is.
    const hasPosition = m[2] !== undefined;
    if (!hasPosition && path.endsWith('.') && !path.endsWith('..')) path = path.slice(0, -1);
    if (path === '' || /^[\d/\\.:]*\d[\d/\\.:]*$/.test(path)) continue;
    const shown = hasPosition ? m[0] : path;
    const match: LinkMatch = { kind: 'path', text: shown, start, end: start + shown.length, path };
    if (m[2]) match.line = Number(m[2]);
    if (m[3]) match.col = Number(m[3]);
    out.push(match);
  }
  return out.sort((a, b) => a.start - b.start);
}

/** C0, DEL and C1 control characters. */
function hasControlChars(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x20 || (c >= 0x7f && c <= 0x9f)) return true;
  }
  return false;
}

const POSIX_SHELLS = new Set(['bash', 'zsh', 'sh', 'dash', 'ksh', 'mksh', 'ash', 'yash']);

/**
 * A `cd` into `dir` for `shell` (the program's file name, e.g. `zsh`, `pwsh`), quoted so that no
 * character in the path is interpreted. `null` when the shell is unknown or the path can't be
 * quoted safely there — the caller then doesn't offer "cd here".
 */
export function cdCommand(shell: string, dir: string): string | null {
  // Control characters (newlines, ESC…) could end the command or drive the terminal.
  if (dir === '' || hasControlChars(dir)) return null;
  const name = shell.toLowerCase();
  // Nothing to quote, in either kind of shell.
  const plain = /^\/[A-Za-z0-9_./@+-]*$/.test(dir);
  if (plain && (POSIX_SHELLS.has(name) || name === 'fish')) return `cd ${dir}`;
  if (POSIX_SHELLS.has(name)) return `cd -- '${dir.replaceAll("'", `'\\''`)}'`;
  if (name === 'fish') return `cd '${dir.replace(/[\\']/g, '\\$&')}'`;
  if (name === 'pwsh' || name === 'powershell') {
    // PowerShell also treats the curly single quotes as quotes.
    return `Set-Location -LiteralPath '${dir.replace(/['\u2018\u2019\u201a\u201b]/g, '$&$&')}'`;
  }
  if (name === 'cmd') {
    // `%` and `!` expand even inside double quotes; `"` can't be escaped.
    return /["%!]/.test(dir) ? null : `cd /d "${dir}"`;
  }
  return null;
}

/** The folder a path link stands for: itself, or the folder a file is in. */
export function folderOf(path: string, isDir: boolean): string {
  if (isDir) return path;
  const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  if (cut <= 0) return path.slice(0, cut + 1) || path;
  // Keep a drive root as `C:\`.
  return /^[A-Za-z]:$/.test(path.slice(0, cut)) ? path.slice(0, cut + 1) : path.slice(0, cut);
}
