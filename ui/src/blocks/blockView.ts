/**
 * Command blocks drawn over one terminal: a gutter bar per block (running, ok, failed), an
 * exit badge on failed commands, and the state the React toolbar and sticky header read.
 *
 * One absolutely positioned layer, redrawn at most once per frame and only for the blocks in
 * view (see `visibleSpans`). Nothing is drawn while a full-screen program has the screen.
 */

import type { IDisposable, Terminal } from '@xterm/xterm';
import type { ShellEvent } from '../ipc/pty';
import { BlockModel, type Block, type BlockState, type LineMarker } from './blockModel';
import {
  GAP_ROWS,
  headingLabel,
  Headings,
  type Heading,
  type PageGeometry,
  commandBox,
  MINIMAL_LIFT,
  minimalLabel,
} from '../page/headings';
import { blockSpan, promptRows, spanAt, visibleSpans, type Span } from './blockLayout';
import { linesText, shareMarkdown, typedCommand } from './blockText';

/** Where a mark goes while a full-screen program has the screen: a marker there would be
 * in the alternate buffer, which is thrown away when the program exits. */
const NOWHERE: LineMarker = { line: -1, isDisposed: true, dispose: () => undefined };

const BAR: Record<BlockState, string> = {
  running: 'bg-accent animate-pulse',
  ok: 'bg-line-strong',
  failed: 'bg-danger',
  unknown: 'bg-line',
};
/** The line beside the output on the page. */
const RULE: Record<BlockState, string> = { ...BAR, ok: 'bg-line' };

/** `16:38`, as the person's system writes it. */
export const clockText = (at: number): string =>
  new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

/** From the top of the input line's frame to its text. */
const FRAME_TEXT = 11;

/** Pixels from the top of the pane. */
export interface BoxArea {
  top: number;
  /** The frame around what is typed; on the page the shell's prompt is above it. */
  line: number;
  bottom: number;
}

/** What the toolbar and the sticky header show. */
export interface BlockChrome {
  hover: {
    id: number;
    /** Pixels from the top of the pane to the block's first visible row. */
    top: number;
    state: BlockState;
    exit: number | null;
    /** How long it ran; `null` while running. */
    duration: number | null;
    hasCommand: boolean;
    canRerun: boolean;
    truncated: boolean;
  } | null;
  /** The running command, when its first line has scrolled out of view. */
  sticky: { id: number; command: string | null; startedAt: number } | null;
  /** The prompt being shown, when its lines are in view: where help for it can go.
   * `line`: where the line for typing starts. `boxed`: the input line has it, so the shell
   * shows nothing below it. */
  prompt: { top: number; line: number; bottom: number; boxed: boolean } | null;
}

/** A command in view, for the notes beside the page. */
export interface Mark {
  id: number;
  /** Its line, in pixels from the top of the pane; at the top once that scrolled out. */
  top: number;
  command: string | null;
  /** The empty line after its output, where a note of one line fits; `null` without one. */
  after: number | null;
}

/** What the context bar shows. */
export interface PaneStatus {
  cwd: string | null;
  venv: string | null;
  /** The newest command, and its exit status once it ended. */
  block: number | null;
  exit: number | null;
  /** The prompt right after that command has been used. */
  past: boolean;
  running: boolean;
  /** A full-screen program (vim, htop) has the pane. */
  fullScreen: boolean;
  /** Changes at every new prompt: time to look at the folder again. */
  prompts: number;
}

export interface BlockViewDeps {
  /** Types into this pane (not broadcast). */
  write(data: string): void;
  /** Puts a command in the input box; `false` when the shell has the prompt. */
  fillBox(command: string): boolean;
  /** Runs a command once the danger shield let it pass; `false` while it checks another. */
  guard(command: string, go: () => void): boolean;
  /** The pane's program is running (it can be typed into). */
  live(): boolean;
  /** The input box has the prompt or is about to: the shell's own prompt can be covered. */
  hidesPrompt(): boolean;
  /** The pixels the input box covers, from the top of the pane, and where its line starts. */
  boxArea(): BoxArea | null;
}

export class BlockView {
  readonly model = new BlockModel<LineMarker>();
  private readonly layer = document.createElement('div');
  private readonly headingLayer = document.createElement('div');
  private readonly headings = new Headings(this.headingLayer);
  private page: PageGeometry | null = null;
  private searching = false;
  private readonly bars: HTMLDivElement[] = [];
  private readonly badges: HTMLDivElement[] = [];
  private readonly subscriptions: IDisposable[] = [];
  private readonly listeners = new Set<() => void>();
  private chrome: BlockChrome = { hover: null, sticky: null, prompt: null };
  private chromeKey = '';
  private paneStatus: PaneStatus = {
    cwd: null,
    venv: null,
    block: null,
    exit: null,
    past: false,
    running: false,
    fullScreen: false,
    prompts: 0,
  };
  private marksNow: readonly Mark[] = [];
  private marksKey = '';
  private readonly markListeners = new Set<() => void>();
  private pointerY: number | null = null;
  private frame = 0;

  /** Draws inside `host` (over the terminal's padding box) and follows the pointer over
   * `pointerArea`, which should also hold the toolbar. */
  constructor(
    private readonly term: Terminal,
    host: HTMLElement,
    private readonly pointerArea: HTMLElement,
    private readonly deps: BlockViewDeps,
  ) {
    this.layer.className = 'pointer-events-none absolute inset-0 z-[5] overflow-hidden';
    this.layer.setAttribute('aria-hidden', 'true');
    this.headingLayer.className = 'absolute inset-x-0 overflow-hidden';
    this.layer.append(this.headingLayer);
    host.append(this.layer);
    const redraw = () => {
      this.schedule();
    };
    this.subscriptions.push(
      term.onRender(redraw),
      term.onScroll(redraw),
      term.onResize(redraw),
      term.buffer.onBufferChange(() => {
        this.updateStatus();
        redraw();
      }),
    );
    pointerArea.addEventListener('mousemove', this.onPointer);
    pointerArea.addEventListener('mouseleave', this.onLeave);
  }

  /** A shell event, applied once xterm has parsed the bytes before it. */
  apply(event: ShellEvent): void {
    const { term } = this;
    const at = () =>
      term.buffer.active.type === 'alternate'
        ? { marker: NOWHERE, x: 0 }
        : { marker: term.registerMarker(0), x: term.buffer.active.cursorX };
    this.model.apply(event, at, Date.now());
    this.updateStatus();
    this.schedule();
  }

  /** Draws the notebook page's headings, or (`null`) plain bars and badges. */
  setPage(page: PageGeometry | null): void {
    this.page = page;
    this.schedule();
  }

  /** While text is searched, headings step aside: a match may be under one. */
  setSearching(on: boolean): void {
    this.searching = on;
    this.schedule();
  }

  /** Something the drawing depends on changed. */
  refresh(): void {
    this.schedule();
  }

  /** Brings back commands of an earlier run (see `BlockModel.restore`). */
  restore(blocks: readonly Block<LineMarker>[]): void {
    this.model.restore(blocks);
    this.updateStatus();
    this.schedule();
  }

  /** Forgets every block (the pane reconnected). */
  reset(): void {
    this.model.dispose();
    this.model.cwd = null;
    this.model.venv = null;
    this.updateStatus();
    this.schedule();
  }

  private updateStatus(): void {
    const { model, paneStatus: old } = this;
    const next: PaneStatus = {
      cwd: model.cwd,
      venv: model.venv,
      block: model.blocks.at(-1)?.id ?? null,
      exit: model.blocks.at(-1)?.exit ?? null,
      past: model.promptsSinceEnd > 1,
      running: model.running !== undefined,
      fullScreen: this.term.buffer.active.type === 'alternate',
      prompts: model.promptId,
    };
    if ((Object.keys(next) as (keyof PaneStatus)[]).every((k) => next[k] === old[k])) return;
    this.paneStatus = next;
    for (const listener of this.listeners) listener();
  }

  /** The context bar's state, for `useSyncExternalStore`. */
  readonly status = (): PaneStatus => this.paneStatus;
  /** The toolbar's state, for `useSyncExternalStore`. */
  readonly snapshot = (): BlockChrome => this.chrome;
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** The commands in view on the page, for `useSyncExternalStore`. */
  readonly marks = (): readonly Mark[] => this.marksNow;
  readonly subscribeMarks = (listener: () => void): (() => void) => {
    this.markListeners.add(listener);
    return () => this.markListeners.delete(listener);
  };

  private setMarks(marks: readonly Mark[]): void {
    if (this.markListeners.size === 0) return; // no margin
    const key = JSON.stringify(marks);
    if (key === this.marksKey) return;
    this.marksKey = key;
    this.marksNow = marks;
    for (const listener of this.markListeners) listener();
  }

  private readonly onPointer = (event: MouseEvent): void => {
    this.pointerY = event.clientY;
    this.schedule();
  };

  private readonly onLeave = (): void => {
    this.pointerY = null;
    this.schedule();
  };

  block(id: number): Block<LineMarker> | undefined {
    for (let i = this.model.blocks.length - 1; i >= 0; i--) {
      const block = this.model.blocks[i];
      if (block?.id === id) return block;
    }
    return undefined;
  }

  /** The output still in the buffer, as text (wrapped lines joined). */
  outputText(block: Block<LineMarker>): string {
    const buffer = this.term.buffer.normal;
    const span = blockSpan(block, buffer.baseY + buffer.cursorY);
    if (!span) return '';
    const from = block.output.isDisposed ? span.top : block.output.line;
    return linesText((y) => buffer.getLine(y), from, span.bottom);
  }

  shareText(block: Block<LineMarker>): string {
    return shareMarkdown(block.command, this.outputText(block), block.exit);
  }

  /** Runs the block's command again, if the pane is at an empty prompt and it is safe to
   * type back (see `typedCommand`). Returns whether it ran. */
  rerun(id: number): boolean {
    const block = this.block(id);
    const typed = block && this.typed(block);
    const command = block?.command;
    if (typed === null || typed === undefined || !command || !this.atEmptyPrompt()) return false;
    return this.deps.guard(command, () => {
      if (!this.atEmptyPrompt()) return; // something was typed meanwhile
      this.deps.write(`${typed}\r`);
      this.model.noteTyped(`${typed}\r`);
    });
  }

  /** Puts a command at the empty prompt without running it. Returns whether it did. */
  insert(command: string): boolean {
    if (this.deps.fillBox(command)) return true;
    const typed = typedCommand(command, this.term.modes.bracketedPasteMode);
    if (typed === null || !this.atEmptyPrompt()) return false;
    this.deps.write(typed);
    this.model.noteTyped(typed);
    this.term.focus();
    return true;
  }

  private typed(block: Block<LineMarker>): string | null {
    if (block.command === null || block.truncated) return null;
    return typedCommand(block.command, this.term.modes.bracketedPasteMode);
  }

  private atEmptyPrompt(): boolean {
    const buf = this.term.buffer.active;
    return (
      this.deps.live() &&
      buf.type === 'normal' &&
      this.model.atEmptyPrompt(buf.baseY + buf.cursorY, buf.cursorX)
    );
  }

  /** Height of the pane, for placing things in it. */
  height(): number {
    return this.pointerArea.clientHeight;
  }

  /** Scrolls so the block's first line is at the top. */
  scrollTo(id: number): void {
    const block = this.block(id);
    const span = block && blockSpan(block, 0);
    if (span) this.term.scrollToLine(span.top);
  }

  dispose(): void {
    cancelAnimationFrame(this.frame);
    for (const s of this.subscriptions.splice(0)) s.dispose();
    this.pointerArea.removeEventListener('mousemove', this.onPointer);
    this.pointerArea.removeEventListener('mouseleave', this.onLeave);
    this.model.dispose();
    this.layer.remove();
    this.listeners.clear();
  }

  private schedule(): void {
    if (this.frame !== 0) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.draw();
    });
  }

  /** O(log n + visible blocks). */
  private draw(): void {
    const { term } = this;
    const buf = term.buffer.active;
    const screen = term.element?.querySelector<HTMLElement>('.xterm-screen');
    if (!screen || buf.type === 'alternate') {
      this.place([], 0, 0, buf.viewportY);
      this.headingLayer.hidden = true;
      this.setMarks([]);
      this.setChrome({ hover: null, sticky: null, prompt: null });
      return;
    }
    const cursorLine = buf.baseY + buf.cursorY;
    const spans = visibleSpans(this.model.blocks, buf.viewportY, term.rows, cursorLine);
    const box = this.layer.getBoundingClientRect();
    const rect = screen.getBoundingClientRect();
    const rowHeight = rect.height / term.rows;
    const y0 = rect.top - box.top;
    this.drawHeadings(spans, cursorLine, y0, rect);
    this.setMarks(
      spans.flatMap(({ id, head, bottom }, i) => {
        const block = this.block(id);
        if (!this.page || !head || !block) return [];
        const line =
          (head.top - buf.viewportY) * rowHeight +
          commandBox(head.rows, rowHeight, this.page.dock === undefined ? undefined : MINIMAL_LIFT)
            .top;
        const command = block.truncated ? null : block.command;
        const next =
          i + 1 < spans.length
            ? spans[i + 1]?.head
            : this.model.prompt && !this.model.running
              ? promptRows(this.model.prompt, cursorLine + 1)
              : null;
        const gap = next?.top === bottom + 1 && next.rows > GAP_ROWS && bottom + 1 >= buf.viewportY;
        const after = gap ? Math.round(y0 + (bottom + 1 - buf.viewportY) * rowHeight) : null;
        return [{ id, top: Math.round(y0 + Math.max(0, line)), command, after }];
      }),
    );

    let hover: BlockChrome['hover'] = null;
    if (this.pointerY !== null && term.modes.mouseTrackingMode === 'none') {
      const row = Math.floor((this.pointerY - rect.top) / rowHeight);
      const span = row >= 0 && row < term.rows ? spanAt(spans, buf.viewportY + row) : undefined;
      const block = span && this.block(span.id);
      if (span && block) {
        hover = {
          id: span.id,
          top: y0 + Math.max(0, this.toolbarLine(span) - buf.viewportY) * rowHeight,
          state: span.state,
          exit: block.exit,
          duration: block.endedAt === null ? null : block.endedAt - block.startedAt,
          hasCommand: block.command !== null,
          canRerun: span.state !== 'running' && this.typed(block) !== null && this.atEmptyPrompt(),
          truncated: block.truncated,
        };
      }
    }
    // The toolbar shows the hovered block's exit status in place of its badge.
    this.place(spans, y0, rowHeight, buf.viewportY, hover?.id);
    const running = this.model.running;
    const first = spans[0];
    const sticky =
      running && first?.id === running.id && first.top < buf.viewportY
        ? { id: running.id, command: running.command, startedAt: running.startedAt }
        : null;
    const top = this.model.prompt?.start ?? this.model.prompt?.input?.marker;
    const shown =
      top !== undefined && !top.isDisposed && cursorLine < buf.viewportY + term.rows && !running;
    const area = this.page && this.deps.boxArea();
    const prompt = shown
      ? {
          ...(area ?? {
            top: Math.round(y0 + Math.max(0, top.line - buf.viewportY) * rowHeight),
            line: Math.round(y0 + (cursorLine - buf.viewportY) * rowHeight),
            bottom: Math.round(y0 + (cursorLine - buf.viewportY + 1) * rowHeight),
          }),
          boxed: area !== null,
        }
      : null;
    this.setChrome({ hover, sticky, prompt });
  }

  /** The toolbar sits on a block's first line, or on the command of its heading. */
  private toolbarLine(span: Span): number {
    return this.page && span.head ? span.head.top + Math.min(2, span.head.rows - 1) : span.top;
  }

  private drawHeadings(spans: Span[], cursorLine: number, y0: number, rect: DOMRect): void {
    const { page, term, model, headingLayer } = this;
    headingLayer.hidden = page === null || this.searching;
    if (!page || this.searching) return;
    const { viewportY } = term.buffer.active;
    const rowHeight = rect.height / term.rows;
    // Nothing is drawn above the first line, where the pane has its padding.
    headingLayer.style.top = `${String(y0)}px`;
    headingLayer.style.height = `${String(rect.height)}px`;
    const headings = spans.flatMap((span): Heading[] => {
      const block = this.block(span.id);
      if (!block || !span.head || span.head.top + span.head.rows <= viewportY) return [];
      const ms = block.endedAt === null ? null : block.endedAt - block.startedAt;
      return [
        {
          number: span.id,
          state: span.state,
          top: (span.head.top - viewportY) * rowHeight,
          rows: span.head.rows,
          command: block.command === null ? null : block.command + (block.truncated ? '…' : ''),
          label:
            page.dock === undefined
              ? headingLabel(span.state, block.exit, ms)
              : minimalLabel(span.state, block.exit, ms, clockText(block.startedAt)),
        },
      ];
    });
    const rows =
      model.prompt?.input && !model.running && this.deps.hidesPrompt()
        ? promptRows(model.prompt, cursorLine + 1)
        : null;
    const area = this.deps.boxArea();
    const top = rows ? (rows.top - viewportY) * rowHeight : 0;
    const prompt: Heading | null = rows && {
      number: model.nextNumber,
      state: 'unknown',
      top,
      rows: rows.rows,
      command: '',
      label: '',
      // On the input line, which may have moved up or grown.
      ...(area && { numberTop: Math.round(area.line - y0 - top + FRAME_TEXT) }),
    };
    const { theme, fontFamily, fontSize } = term.options;
    this.headings.draw(headings, prompt, {
      ...page,
      rowHeight,
      width: rect.width,
      background: theme?.background ?? '#000000',
      fontFamily: fontFamily ?? 'monospace',
      fontSize: fontSize ?? 13,
    });
  }

  /** Positions one bar per visible block, and a badge on each failed one; spare elements
   * from the pool are hidden. */
  private place(
    spans: Span[],
    y0: number,
    rowHeight: number,
    viewportY: number,
    hovered?: number,
  ): void {
    const rows = this.term.rows;
    let badgeCount = 0;
    const { page } = this;
    spans.forEach((span, i) => {
      const first = page && span.head ? span.head.top + span.head.rows : span.top;
      const top = Math.max(first, viewportY) - viewportY;
      const bottom = Math.min(span.bottom, viewportY + rows - 1) - viewportY;
      const bar = (this.bars[i] ??= this.element('absolute left-1 w-[3px] rounded-full'));
      bar.className = page
        ? `absolute w-[3px] ${RULE[span.state]}`
        : `absolute left-1 w-[3px] rounded-full transition-colors ${BAR[span.state]}`;
      bar.style.left = page ? `${String(page.rule)}px` : '';
      bar.style.top = `${String(y0 + top * rowHeight + 2)}px`;
      bar.style.height = `${String(Math.max(2, (bottom - top + 1) * rowHeight - 4))}px`;
      // A command without output has none, and the minimal look none at all.
      bar.hidden = page !== null && (bottom < top || page.dock !== undefined);
      const line = span.commandLine - viewportY;
      if (!page && span.state === 'failed' && span.id !== hovered && line >= 0 && line < rows) {
        const badge = (this.badges[badgeCount++] ??= this.element(
          'absolute right-5 flex items-center rounded-full bg-danger/15 px-1.5 font-ui text-[11px] font-medium text-danger',
        ));
        badge.textContent = `exit ${String(span.exit)}`;
        badge.style.top = `${String(y0 + line * rowHeight)}px`;
        badge.style.height = `${String(rowHeight)}px`;
        badge.hidden = false;
      }
    });
    for (const el of this.bars.slice(spans.length)) el.hidden = true;
    for (const el of this.badges.slice(badgeCount)) el.hidden = true;
  }

  private element(className: string): HTMLDivElement {
    const el = document.createElement('div');
    el.className = className;
    this.layer.append(el);
    return el;
  }

  private setChrome(next: BlockChrome): void {
    const key = JSON.stringify(next);
    if (key === this.chromeKey) return;
    this.chromeKey = key;
    this.chrome = next;
    for (const listener of this.listeners) listener();
  }
}
