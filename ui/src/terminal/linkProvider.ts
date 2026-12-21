import type { IBufferCellPosition, ILink, ILinkProvider, Terminal } from '@xterm/xterm';
import type { PathInfo } from '../ipc/bindings';
import { statPaths } from '../ipc/pty';
import { findLinks, type LinkMatch } from './links';

/** A link the user is pointing at, as the rest of the UI sees it. */
export type TermLink =
  | { kind: 'url'; url: string }
  | { kind: 'path'; shown: string; info: PathInfo; line?: number; col?: number };

export interface LinkHandlers {
  activate: (link: TermLink, event: MouseEvent) => void;
  hover: (link: TermLink, event: MouseEvent) => void;
  leave: () => void;
}

/** A soft-wrapped line longer than this many rows is only searched around the pointer. */
const MAX_ROWS = 16;
const CACHE_MS = 10_000;
const CACHE_MAX = 256;

interface Logical {
  text: string;
  /** Buffer cell (1-based) for each UTF-16 unit of `text`. */
  cells: IBufferCellPosition[];
}

/**
 * The soft-wrapped line around buffer row `row` (0-based), with a cell for every character, so
 * wide characters (CJK, emoji) map back to the right columns. O(cols × rows).
 */
function logicalLine(term: Terminal, row: number): Logical {
  const buf = term.buffer.active;
  let first = row;
  while (first > 0 && row - first < MAX_ROWS && buf.getLine(first)?.isWrapped) first--;
  let text = '';
  const cells: IBufferCellPosition[] = [];
  const cell = buf.getNullCell();
  for (let y = first; y < first + MAX_ROWS; y++) {
    const line = buf.getLine(y);
    if (!line || (y > first && !line.isWrapped)) break;
    for (let x = 0; x < term.cols; x++) {
      if (!line.getCell(x, cell) || cell.getWidth() === 0) continue;
      const chars = cell.getChars() || ' ';
      text += chars;
      // One entry per UTF-16 unit, so string offsets index straight into `cells`.
      const pos = { x: x + 1, y: y + 1 };
      cells.push(...Array<IBufferCellPosition>(chars.length).fill(pos));
    }
  }
  return { text, cells };
}

/**
 * Makes URLs and existing paths in a pane clickable. Paths are checked with the core only when
 * the pointer rests on their line, and remembered for 10 s.
 */
export class LinkProvider implements ILinkProvider {
  private readonly cache = new Map<string, { info: PathInfo | null; at: number }>();

  constructor(
    private readonly term: Terminal,
    private readonly pane: () => number | undefined,
    private readonly handlers: LinkHandlers,
    /** Paths in a remote (SSH) pane name remote files, so only URLs are links there. */
    private readonly urlsOnly = false,
  ) {}

  provideLinks(bufferLineNumber: number, callback: (links: ILink[] | undefined) => void): void {
    const { text, cells } = logicalLine(this.term, bufferLineNumber - 1);
    const found = findLinks(text).filter(
      (m) =>
        (!this.urlsOnly || m.kind === 'url') &&
        cells.slice(m.start, m.end).some((c) => c.y === bufferLineNumber),
    );
    if (found.length === 0) {
      callback(undefined);
      return;
    }
    void this.resolve(found).then((links) => {
      const out = links.flatMap(({ match, link }) => {
        const start = cells[match.start];
        const end = cells[match.end - 1];
        return start && end ? [this.toXterm(match, link, start, end)] : [];
      });
      callback(out.length > 0 ? out : undefined);
    });
  }

  private toXterm(
    match: LinkMatch,
    link: TermLink,
    start: IBufferCellPosition,
    end: IBufferCellPosition,
  ): ILink {
    return {
      range: { start, end },
      text: match.text,
      decorations: { pointerCursor: false, underline: true },
      activate: (event) => {
        this.handlers.activate(link, event);
      },
      hover: (event) => {
        this.handlers.hover(link, event);
      },
      leave: () => {
        this.handlers.leave();
      },
    };
  }

  /** Turns matches into links; paths that don't exist here are dropped. */
  private async resolve(found: LinkMatch[]): Promise<{ match: LinkMatch; link: TermLink }[]> {
    const pane = this.pane();
    const now = Date.now();
    const paths = [...new Set(found.flatMap((m) => (m.kind === 'path' && m.path ? [m.path] : [])))];
    const unknown = paths.filter((p) => {
      const hit = this.cache.get(`${String(pane)}|${p}`);
      return !hit || now - hit.at > CACHE_MS;
    });
    if (pane !== undefined && unknown.length > 0) {
      let infos: (PathInfo | null)[] = [];
      try {
        infos = await statPaths(pane, unknown.slice(0, 32));
      } catch {
        // An exited pane or a slow disk: those paths just aren't links this time.
      }
      if (this.cache.size > CACHE_MAX) this.cache.clear();
      unknown.forEach((p, i) => {
        this.cache.set(`${String(pane)}|${p}`, { info: infos[i] ?? null, at: now });
      });
    }
    return found.flatMap((match): { match: LinkMatch; link: TermLink }[] => {
      if (match.kind === 'url') return [{ match, link: { kind: 'url', url: match.text } }];
      const info = match.path ? this.cache.get(`${String(pane)}|${match.path}`)?.info : null;
      if (!info) return [];
      const link: TermLink = { kind: 'path', shown: match.text, info };
      if (match.line !== undefined) link.line = match.line;
      if (match.col !== undefined) link.col = match.col;
      return [{ match, link }];
    });
  }
}
