import { announce, endedText } from '../a11y/announce';
import { FitAddon } from '@xterm/addon-fit';
import type { SearchAddon } from '@xterm/addon-search';
import { SerializeAddon } from '@xterm/addon-serialize';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { WebglAddon } from '@xterm/addon-webgl';
import { Terminal } from '@xterm/xterm';
import { errorMessage, hasErrorCode, type Settings } from '../ipc';
import {
  ackPane,
  binaryStringToBytes,
  commandEnded,
  killPane,
  paneCwd,
  onPaneExit,
  resizePane,
  spawnPane,
  writePane,
  writePanes,
  type Launch,
  type PaneOutput,
  type ShellEvent,
} from '../ipc/pty';
import type { Theme } from '../themes/types';
import { LinkProvider, type TermLink } from './linkProvider';
import { shellStarts } from '../session/launchSize';
import { sshHostId } from '../ssh/hosts';
import { createImageAddon, whenIdle } from './images';
import { findDecorations, type FindOptions, type FindResults } from './find';
import { needsPasteWarning, sanitizePaste } from './paste';
import { fontStack, lookOptions, RESIZE_DEBOUNCE_MS, terminalOptions } from './config';
import { bench } from './frameStats';
import { debounce, GridSize } from './resize';
import { nextFrame, WriteScheduler } from './writeScheduler';
import { InputBox } from '../input/inputBox';
import type { HoverPart } from '../input/editor';
import { completeLine } from '../ipc/complete';
import { searchHistory } from '../ipc/history';
import { BlockView } from '../blocks/blockView';
import type { PageGeometry } from '../page/headings';
import { blockState } from '../blocks/blockModel';
import { isTyping, typedCommand } from '../blocks/blockText';
import type { PaneWatcher, RunPort } from '../workflows/run';
import { askDanger, checkCommand, shieldOn } from '../learn/dangers';
import { SendGuard } from '../learn/sendGuard';
import { MOVES, typedLines } from '../learn/typedLine';
import { placeBlocks, saveBlocks } from '../session/marks';
import type { PaneRestore } from './registry';

/** Commands shorter than this end without a notification (the core checks too). */
const LONG_SECONDS = 10;
/** How long after the first Enter the hooks may still be starting. */
const INTEGRATION_GRACE_MS = 2000;

/** Past commands Up can reach. */
const RECALLED = 200;

/** The shell shows a key this long after it was pressed; Enter waits for it before the danger
 * shield reads the line. */
const ECHO_MS = 30;

const DIM = '\x1b[2m';
const RED = '\x1b[31m';
const RESET = '\x1b[0m';

export interface SessionEvents {
  /** The program set a window title (OSC 0/2). */
  onTitle?: (title: string) => void;
  /** The shell started; `shell` is its display name. */
  /** The shell is in this folder now. */
  onCwd?: (path: string) => void;
  onStart?: (shell: string) => void;
  /** The shell exited (`null` = killed by a signal). */
  onExit?: (code: number | null) => void;
  /** A paste would run several commands at once: ask, then call `paste` (or not). */
  onRiskyPaste?: (text: string) => void;
  /** The pointer rests on a link / left it. */
  onLinkHover?: (link: TermLink, event: MouseEvent) => void;
  onLinkLeave?: () => void;
  /** A link was clicked (the handler checks the modifier). */
  onLinkActivate?: (link: TermLink, event: MouseEvent) => void;
  /** Broadcast input: the panes typing should go to, or `undefined` for just this one. */
  broadcastTargets?: () => TerminalSession[] | undefined;
  /** Explains the part of a command at an offset, for the pointer in the input box. */
  explain?: (pane: number, text: string, at: number) => Promise<HoverPart | null>;
  /** The text or the cursor in the input box changed. */
  onCursor?: (pane: number, text: string, at: number) => void;
  /** Ctrl+R in the input box. */
  onSearchHistory?: () => void;
  /** Lumen started the shell with its hooks, but no mark arrived: no blocks in this pane. */
  onIntegrationMissing?: () => void;
}

/** Waits for the font so xterm measures the right cell size. */
async function fontsReady(settings: Settings): Promise<void> {
  try {
    await document.fonts.load(`${String(settings.fontSize)}px ${fontStack(settings.fontFamily)}`);
  } catch {
    // Fallback fonts still work; cell size is measured from whatever loaded.
  }
}

/**
 * One terminal pane: an xterm.js instance wired to a shell in a PTY.
 * Components only mount and dispose it.
 */
export class TerminalSession {
  private pane: number | undefined;
  /** The pane's program or connection has ended (an SSH pane can reconnect). */
  private ended = false;
  /** Listeners of the current shell or connection, replaced on reconnect. */
  private readonly connection: (() => void)[] = [];
  private pendingAck = 0;
  private disposed = false;
  private readonly cleanups: (() => void)[] = [];
  private readonly term: Terminal;
  private readonly fit = new FitAddon();
  private readonly serializer = new SerializeAddon();
  /** Loaded on first find, so startup doesn't pay for it. */
  private search?: Promise<SearchAddon>;
  private theme: Theme;
  /** Receives match counts while the find bar is open. */
  onFindResults: ((results: FindResults) => void) | undefined;
  /** Bumped on every output batch, so the session saver can skip unchanged panes. */
  outputVersion = 0;
  /** The shell's program name (`zsh`, `pwsh`…), once it started. */
  shellName = '';
  /** The folder the shell's hooks last reported (local panes only). */
  private page: PageGeometry | null = null;
  private shellCwd: string | null = null;
  /** Command blocks; created when the terminal is mounted. */
  blocks?: BlockView;
  /** Lumen's own editor at the prompt; local panes only. */
  private box?: InputBox;
  private settings: Settings;
  /** Every command Lumen sends goes through this. */
  private readonly guard: SendGuard;
  /** The shell was started with Lumen's hooks. */
  hooked = false;
  /** Waiting for the first Enter, to see whether the shell's hooks work. */
  private armed = false;
  private lastTyped = 0;
  /** The prompt at which the cursor may have moved off the end of the line. */
  private movedAt = -1;
  private readonly grid = new GridSize();
  private readonly scheduler: WriteScheduler;

  private constructor(
    private readonly container: HTMLElement,
    theme: Theme,
    settings: Settings,
    private readonly events: SessionEvents,
    private readonly launch: Launch,
  ) {
    this.theme = theme;
    this.settings = settings;
    this.term = new Terminal(terminalOptions(theme, settings));
    this.guard = new SendGuard({
      enabled: () => shieldOn() && !this.isRemote && this.blocks?.model.seenMark === true,
      check: async (command) => (this.pane === undefined ? [] : checkCommand(this.pane, command)),
      ask: (command, dangers) =>
        askDanger(command, dangers, this.events.broadcastTargets?.()?.length ?? 1),
      replay: (data) => {
        this.onKeys(data);
      },
    });
    this.cleanups.push(() => {
      this.guard.dispose();
    });
    this.scheduler = new WriteScheduler({
      write: (data, done) => {
        this.term.write(data, () => {
          bench?.markWrite();
          done();
        });
      },
      ack: (bytes) => {
        this.ack(bytes);
      },
      requestFrame: nextFrame,
      onEvent: (event) => {
        this.onShellEvent(event);
      },
    });
  }

  /** Creates the terminal inside `container` and starts the user's shell. With `connect` false
   * (a restored SSH pane) nothing starts until [`connect`](TerminalSession.connect). */
  static async open(
    container: HTMLElement,
    theme: Theme,
    settings: Settings,
    events: SessionEvents = {},
    launch: Launch = {},
    restored?: PaneRestore,
    connect = true,
    page: PageGeometry | null = null,
  ): Promise<TerminalSession> {
    await fontsReady(settings);
    const session = new TerminalSession(container, theme, settings, events, launch);
    session.mount(page);
    if (restored?.scrollback) {
      session.showRestored(restored, connect ? 'restored' : 'disconnected');
    }
    if (connect) await session.start();
    return session;
  }

  /** A remote (SSH) pane: its paths aren't local files. */
  get isRemote(): boolean {
    return sshHostId(this.launch.profile) !== undefined;
  }

  /** (Re)connects a remote pane that isn't running: a restored one, or one whose connection
   * ended. Output continues below what is already there. */
  async connect(): Promise<void> {
    if (this.disposed || (this.pane !== undefined && !this.ended)) return;
    for (const cleanup of this.connection.splice(0)) cleanup();
    if (this.pane !== undefined) void killPane(this.pane).catch(() => undefined);
    this.pane = undefined;
    this.ended = false;
    this.shellCwd = null;
    this.blocks?.reset();
    this.term.write('\r\n');
    await this.start();
  }

  /** Applies theme and appearance settings live; refits when the cell size changes. */
  setLook(theme: Theme, settings: Settings): void {
    this.theme = theme;
    this.settings = settings;
    this.box?.setLook({ theme, settings });
    const next = lookOptions(theme, settings);
    const { options } = this.term;
    const resized =
      options.fontFamily !== next.fontFamily ||
      options.fontSize !== next.fontSize ||
      options.lineHeight !== next.lineHeight;
    this.term.options = next;
    if (resized) {
      void fontsReady(settings).then(() => {
        this.onContainerResize();
      });
    }
  }

  /** Draws the pane as a notebook page, or (`null`) as a plain terminal. */
  setPage(page: PageGeometry | null): void {
    this.blocks?.setPage(page);
    this.box?.setPage(page);
    this.page = page;
    this.pad();
  }

  /** The page's margins; a full-screen program (vim, htop) gets the whole pane instead. */
  private pad(): void {
    // On xterm's own element, whose padding FitAddon takes into account.
    const { element, buffer } = this.term;
    const { page } = this;
    const padding =
      page === null || buffer.active.type === 'alternate'
        ? ''
        : page.dock === undefined
          ? `8px 16px 36px ${String(page.text)}px`
          : `6px 24px ${String(page.dock + 6)}px ${String(page.text)}px`;
    if (!element || element.style.padding === padding) return;
    element.style.padding = padding;
    this.onContainerResize();
  }

  /** The row below the input line on the page. */
  get footer(): HTMLElement | null {
    return this.box?.footer ?? null;
  }

  focus(): void {
    if (this.box?.active === true) this.box.focus();
    else this.term.focus();
  }

  /** Turns the input box on or off here (setting, profile, or the shortcut). */
  setInputBox(on: boolean): void {
    this.box?.setEnabled(on);
  }

  /** Broadcast input was switched: the box steps aside while it is on. */
  refreshInputBox(): void {
    this.box?.refresh();
  }

  /** The input box has the prompt. */
  get boxActive(): boolean {
    return this.box?.active === true;
  }

  /** Moves the box's text to the shell's own line editor. */
  editInShell(): void {
    this.box?.handOver();
  }

  /** Its size in character cells. */
  get size(): { cols: number; rows: number } {
    return { cols: this.term.cols, rows: this.term.rows };
  }

  /** The core's id for this pane's PTY, once the shell started. */
  get ptyPane(): number | undefined {
    return this.pane;
  }

  /** Whether a full-screen program (vim, less, htop) owns the screen. */
  inAltScreen(): boolean {
    return this.term.buffer.active.type === 'alternate';
  }

  /** The last `lines` lines with their colours, as escape sequences, and on the page where
   * its commands are in them (for session restore). */
  save(lines: number): Pick<PaneRestore, 'scrollback' | 'blocks'> {
    // Modes (mouse reporting, app cursor keys…) belong to the old program, not the new shell.
    const plain = { excludeAltBuffer: true, excludeModes: true };
    if (!this.page || !this.blocks || this.isRemote) {
      return {
        scrollback: this.serializer.serialize({ scrollback: lines, ...plain }),
        blocks: [],
      };
    }
    const { term } = this;
    const { model } = this.blocks;
    const buffer = term.buffer.normal;
    const first = Math.max(0, buffer.length - lines - term.rows);
    let last = buffer.baseY + buffer.cursorY;
    // The new shell shows a prompt of its own; an empty one above it would only be in the way.
    const prompt = model.typedAtPrompt ? null : model.prompt?.start;
    if (prompt && prompt.line >= 0) last = prompt.line - (model.prompt?.startX === 0 ? 1 : 0);
    if (last < first) return { scrollback: '', blocks: [] };
    return {
      scrollback: this.serializer.serialize({ range: { start: first, end: last }, ...plain }),
      blocks: saveBlocks(model.blocks, buffer, term.cols, first, last),
    };
  }

  /** Types a command at the prompt without running it. Refused (returns false) when the
   * pane has ended, or when the text isn't safe to type back (see `typedCommand`). */
  typeCommand(command: string): boolean {
    if (this.pane === undefined || this.ended) return false;
    if (this.fillBox(command)) return true;
    const typed = typedCommand(command, this.term.modes.bracketedPasteMode);
    if (typed === null) return false;
    void writePane(this.pane, { kind: 'text', data: typed }).catch(() => undefined);
    this.blocks?.model.noteTyped(typed);
    this.term.focus();
    return true;
  }

  /** Like `typeCommand`, but the command takes the place of what is typed in the box. Refused
   * when there is text at the shell's own prompt: the two would run as one command. */
  insertCommand(command: string): boolean {
    if (this.box?.active !== true && this.blocks?.model.typedAtPrompt === true) return false;
    return this.typeCommand(command);
  }

  /** Puts a command on the input line and runs it, as if typed there (the danger shield looks
   * at it too). In place of something typed it is only put there: undo brings that back. */
  run(command: string): void {
    if (this.box?.active !== true) return;
    const { empty } = this.box;
    if (this.insertCommand(command) && empty) this.box.submit();
  }

  /** Text on the empty input line. */
  setHint(text: string): void {
    this.box?.setHint(text);
  }

  /** Lets a workflow run its steps in this pane; `undefined` when it is over. */
  watcher: PaneWatcher | undefined;

  /** What a workflow needs from this pane; `undefined` when commands can't be followed here:
   * SSH panes, and shells without Lumen's hooks. */
  get runner(): RunPort | undefined {
    const { box, blocks } = this;
    if (!box || blocks?.model.seenMark !== true || this.pane === undefined || this.ended) {
      return undefined;
    }
    const { model } = blocks;
    return {
      prompt: () => model.promptId,
      lastBlock: () => model.blocks.at(-1)?.id ?? 0,
      since: (id) => model.blocks.filter((b) => b.id > id).map(blockState),
      exit: () => model.blocks.at(-1)?.exit ?? null,
      idle: () => box.idle,
      run: (command, refused) => box.run(command, refused),
    };
  }

  /** Pastes text as the user would (bracketed when the program asked for it). */
  paste(text: string): void {
    if (this.box?.active === true) {
      // The lines were agreed to one by one, so they are the shell's; else it is text to edit.
      const lines = !this.term.modes.bracketedPasteMode && /[\r\n]/.test(text.trimEnd());
      if (!lines) {
        this.box.paste(text);
        return;
      }
      this.box.handOver();
    }
    this.term.paste(sanitizePaste(text));
    this.term.focus();
  }

  /** Finds `query` in this pane's output, highlighting every match; `backwards` for Shift+Enter.
   * Returns whether there is a match. */
  async find(query: string, options: FindOptions, backwards = false): Promise<boolean> {
    const search = await this.searchAddon();
    if (this.disposed) return false;
    const opts = { ...options, decorations: findDecorations(this.theme) };
    if (query === '') {
      search.clearDecorations();
      return false;
    }
    return backwards
      ? search.findPrevious(query, opts)
      : search.findNext(query, { ...opts, incremental: true });
  }

  /** Removes match highlights (when the find bar closes). */
  clearFind(): void {
    void this.search?.then((s) => {
      s.clearDecorations();
    });
    this.term.clearSelection();
  }

  private searchAddon(): Promise<SearchAddon> {
    this.search ??= import('@xterm/addon-search').then(({ SearchAddon }) => {
      const addon = new SearchAddon();
      this.term.loadAddon(addon);
      addon.onDidChangeResults(({ resultIndex, resultCount }) => {
        this.onFindResults?.({ index: resultIndex, count: resultCount });
      });
      return addon;
    });
    return this.search;
  }

  /** The shell's current folder: from its hooks when they report it (any OS), else asked
   * from the OS (not on Windows). */
  async cwd(): Promise<string | null> {
    if (this.pane === undefined) return null;
    return this.shellCwd ?? paneCwd(this.pane).catch(() => null);
  }

  private onShellEvent(event: ShellEvent): void {
    this.blocks?.apply(event);
    this.box?.refresh();
    this.watcher?.changed();
    if (event.kind.kind === 'commandEnd') {
      announce(endedText(this.blocks?.model.blocks.at(-1)?.exit ?? null));
      this.notifyEnd();
    }
    // A remote shell's folder is on another machine: no use for local tabs or links.
    if (event.kind.kind === 'cwd' && !this.isRemote) {
      this.shellCwd = event.kind.path;
      this.events.onCwd?.(event.kind.path);
    }
  }

  /** Lets the core tell the user about a long command, if they are looking elsewhere. */
  private notifyEnd(): void {
    const block = this.blocks?.model.blocks.at(-1);
    if (this.pane === undefined || this.isRemote || !block?.endedAt) return;
    const seconds = Math.floor((block.endedAt - block.startedAt) / 1000);
    if (seconds < LONG_SECONDS || document.hasFocus()) return;
    void commandEnded(this.pane, block.command, block.exit, seconds).catch(() => undefined);
  }

  /** After the first Enter, gives the hooks a moment, then reports if none ever spoke. Type-
   * ahead before the first prompt is why it doesn't judge at once. */
  private watchIntegration(): void {
    const timer = setTimeout(() => {
      if (!this.disposed && !this.ended && this.blocks?.model.seenMark === false) {
        this.events.onIntegrationMissing?.();
      }
    }, INTEGRATION_GRACE_MS);
    this.cleanups.push(() => {
      clearTimeout(timer);
    });
  }

  /** Writes saved output back, then a divider; the new shell's prompt follows below it. */
  private showRestored(saved: PaneRestore, how: 'restored' | 'disconnected'): void {
    const { term } = this;
    const time = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    const top = term.registerMarker(0);
    term.write(`${saved.scrollback}\x1b[0m\r\n`, () => {
      // Gone when a narrower window made more lines than the terminal keeps.
      const whole = !top.isDisposed;
      top.dispose();
      if (this.disposed || !this.page || !whole || saved.blocks.length === 0) return;
      this.blocks?.restore(placeBlocks(saved.blocks, term));
    });
    term.write(`${DIM}── ${how} · ${time} ──${RESET}\r\n`);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const cleanup of [...this.connection.splice(0), ...this.cleanups.splice(0)]) cleanup();
    this.scheduler.dispose();
    this.box?.dispose();
    this.blocks?.dispose();
    if (this.pane !== undefined) void killPane(this.pane).catch(() => undefined);
    this.term.dispose();
  }

  private mount(page: PageGeometry | null): void {
    const { term } = this;
    term.loadAddon(this.fit);
    term.loadAddon(this.serializer);
    term.loadAddon(new Unicode11Addon());
    term.unicode.activeVersion = '11';
    term.open(this.container);
    this.blocks = new BlockView(
      term,
      this.container,
      this.container.parentElement ?? this.container,
      {
        write: (data) => {
          this.write(data);
        },
        fillBox: (command) => this.fillBox(command),
        guard: (command, go) => this.guard.send({ commands: () => [command], go }),
        live: () => this.pane !== undefined && !this.ended,
        hidesPrompt: () => this.box?.hidesPrompt === true,
        boxArea: () => this.box?.covered ?? null,
      },
    );
    if (!this.isRemote) this.mountBox(this.blocks);
    this.loadWebgl();
    this.setPage(page);
    const buffers = term.buffer.onBufferChange(() => {
      this.pad();
    });
    this.cleanups.push(() => {
      buffers.dispose();
    });
    this.fit.fit();
    this.grid.update(term.cols, term.rows);

    const title = term.onTitleChange((t) => this.events.onTitle?.(t));
    this.cleanups.push(() => {
      title.dispose();
    });

    // Runs before xterm's own paste handler (capture phase on an ancestor).
    const onPaste = (e: ClipboardEvent) => {
      const text = e.clipboardData?.getData('text/plain');
      if (!text) return;
      e.preventDefault();
      e.stopPropagation();
      const clean = sanitizePaste(text);
      const ctx = {
        bracketed: term.modes.bracketedPasteMode,
        altScreen: term.buffer.active.type === 'alternate',
      };
      if (this.events.onRiskyPaste && needsPasteWarning(clean, ctx))
        this.events.onRiskyPaste(clean);
      else this.paste(clean);
    };
    this.container.addEventListener('paste', onPaste, { capture: true });
    const links = term.registerLinkProvider(
      new LinkProvider(
        term,
        () => this.pane,
        {
          activate: (link, event) => this.events.onLinkActivate?.(link, event),
          hover: (link, event) => this.events.onLinkHover?.(link, event),
          leave: () => this.events.onLinkLeave?.(),
        },
        this.isRemote,
      ),
    );
    this.cleanups.push(() => {
      links.dispose();
    });
    this.cleanups.push(() => {
      this.container.removeEventListener('paste', onPaste, { capture: true });
    });

    const observer = new ResizeObserver(this.onContainerResize);
    observer.observe(this.container);
    this.cleanups.push(() => {
      observer.disconnect();
      this.onContainerResize.cancel();
    });
    term.focus();
  }

  private write(data: string): void {
    if (this.pane === undefined) return;
    void writePane(this.pane, { kind: 'text', data }).catch(() => undefined);
  }

  private fillBox(command: string): boolean {
    if (this.box?.active !== true) return false;
    // The same rule as for typing it: nothing the shell would act on by itself.
    if (typedCommand(command, this.term.modes.bracketedPasteMode) === null) return false;
    this.box.fill(command);
    return true;
  }

  private mountBox(blocks: BlockView): void {
    this.box = new InputBox(
      this.term,
      this.container.parentElement ?? this.container,
      { theme: this.theme, settings: this.settings },
      {
        model: blocks.model,
        live: () => this.pane !== undefined && !this.ended,
        send: (data) => {
          this.write(data);
        },
        guard: (command, go, cancelled) =>
          this.guard.send({ commands: () => [command], go, cancelled }),
        broadcasting: () => (this.events.broadcastTargets?.()?.length ?? 0) > 1,
        history: async () => {
          const page = await searchHistory({
            query: '',
            cwd: null,
            exit: 'any',
            before: null,
            limit: RECALLED,
          });
          return page.items.filter((i) => !i.truncated).map((i) => i.command);
        },
        suggest: async (before, asked) => {
          if (this.pane === undefined) return { replace: 0, items: [] };
          return completeLine(this.pane, before, asked);
        },
        explain: async (text, at) =>
          this.pane === undefined ? null : (this.events.explain?.(this.pane, text, at) ?? null),
        onCursor: (text, at) => {
          if (this.pane !== undefined) this.events.onCursor?.(this.pane, text, at);
        },
        searchHistory: () => this.events.onSearchHistory?.(),
        onTyping: () => this.watcher?.typed(),
        onRiskyPaste: (text) => this.events.onRiskyPaste?.(text),
        onMoved: () => {
          blocks.refresh();
        },
      },
    );
  }

  /** Inline images, once the pane is idle: startup doesn't wait for the addon. */
  private loadImages(): void {
    createImageAddon()
      .then((addon) => {
        if (this.disposed) addon.dispose();
        else this.term.loadAddon(addon);
      })
      .catch((err: unknown) => {
        console.warn('[lumen] inline images unavailable:', err);
      });
  }

  /** GPU rendering when available; xterm's DOM renderer otherwise. */
  private loadWebgl(): void {
    try {
      const webgl = new WebglAddon();
      webgl.onContextLoss(() => {
        webgl.dispose();
      });
      this.term.loadAddon(webgl);
    } catch {
      // No WebGL2 (e.g. some VMs): the DOM renderer stays active.
    }
  }

  private async start(): Promise<void> {
    const { term } = this;
    try {
      const { pane, shell, integration } = await this.spawn();
      if (this.disposed) {
        void killPane(pane).catch(() => undefined);
        return;
      }
      this.pane = pane;
      this.flushPendingAck();
      this.shellName = shell;
      this.events.onStart?.(shell);
      whenIdle(() => {
        this.loadImages();
      });
      const unlisten = await onPaneExit(pane, (code) => {
        this.ended = true;
        this.watcher?.ended();
        this.scheduler.flushNow(); // the program's last output comes before the exit line
        term.write(
          `\r\n${DIM}[process exited with code ${code === null ? 'signal' : String(code)}]${RESET}\r\n`,
        );
        this.events.onExit?.(code);
      });
      this.connection.push(unlisten);
      this.armed = integration;
      this.hooked = integration;
      const onData = term.onData((data) => {
        bench?.markInput();
        if (!isTyping(data) || !this.guard.hold(data)) this.onKeys(data);
      });
      const onBinary = term.onBinary((data) => {
        void writePane(pane, { kind: 'bytes', data: binaryStringToBytes(data) }).catch(
          () => undefined,
        );
      });
      this.connection.push(
        () => {
          onData.dispose();
        },
        () => {
          onBinary.dispose();
        },
      );
      // The container may have changed size while the shell was starting.
      this.onContainerResize();
    } catch (err) {
      const what = this.isRemote ? 'connect' : 'start a shell';
      term.write(`${RED}Could not ${what}: ${errorMessage(err)}${RESET}\r\n`);
      this.ended = true;
      this.events.onExit?.(null); // keeps the pane, marked ended (SSH panes offer Reconnect)
    }
  }

  /** Keys for the shell, or an answer of the terminal itself to a program. */
  private onKeys(data: string): void {
    if (this.box?.active === true && isTyping(data)) {
      this.box.redirect(data); // a key that beat the focus change
      return;
    }
    // Automation and some input methods send text and Enter as one.
    const [, text, enter] = /^([^\p{Cc}]+)?([\r\n])$/u.exec(data) ?? [];
    if (enter === undefined || !this.canRead) {
      this.forward(data);
      return;
    }
    if (text !== undefined) this.forward(text);
    this.guard.send({
      commands: () => this.readTyped(),
      wait: Math.max(0, Math.ceil(this.lastTyped + ECHO_MS - performance.now())),
      go: () => {
        this.forward(enter);
      },
      cancelled: () => {
        this.focus();
      },
    });
  }

  /** Something may be typed at the shell's own prompt. Never true while a command runs, so
   * what a program asks for (a password) is never read. */
  private get canRead(): boolean {
    const model = this.blocks?.model;
    const input = model?.prompt?.input;
    return (
      !this.isRemote &&
      model?.running === undefined &&
      input !== undefined &&
      input !== null &&
      !input.marker.isDisposed &&
      !this.inAltScreen()
    );
  }

  /** The command being typed, in the box or at the shell's own prompt; may be empty. */
  get typedCommand(): string {
    if (this.box?.active === true) return this.box.text;
    return this.canRead ? (this.readTyped()[0] ?? '') : '';
  }

  /** The line typed here, and those of the other panes that get the same keys. */
  private readTyped(): string[] {
    const targets = this.events.broadcastTargets?.() ?? [this];
    return targets.flatMap((session) => {
      const model = session.blocks?.model;
      const input = model?.prompt?.input;
      if (!session.canRead || !model || !input) return [];
      const from = { line: input.marker.line, x: input.x };
      // The other panes move along with this one.
      const moved = this.movedAt === this.blocks?.model.promptId;
      return typedLines(session.term.buffer.active, session.term.cols, from, moved);
    });
  }

  private forward(data: string): void {
    const { pane } = this;
    if (pane === undefined) return;
    if (isTyping(data)) {
      const model = this.blocks?.model;
      if (model && MOVES.test(data)) this.movedAt = model.promptId;
      this.lastTyped = performance.now();
      model?.noteTyped(data);
      this.watcher?.typed();
    }
    if (this.armed && data.includes('\r')) {
      this.armed = false;
      this.watchIntegration();
    }
    const targets = this.events.broadcastTargets?.()?.flatMap((s) => s.pane ?? []);
    const input = { kind: 'text', data } as const;
    if (targets && targets.length > 1) void writePanes(targets, input).catch(() => undefined);
    else void writePane(pane, input).catch(() => undefined);
  }

  /** Spawns with the pane's profile; if that profile or shell is gone (deleted, uninstalled),
   * says so and starts the default shell in the same folder instead of leaving a dead pane. */
  private async spawn(): Promise<Awaited<ReturnType<typeof spawnPane>>> {
    const { term } = this;
    const onOutput = ({ data, events, consumed }: PaneOutput) => {
      this.outputVersion++;
      this.scheduler.push(data, events, consumed);
    };
    shellStarts(term.cols, term.rows);
    try {
      return await spawnPane(term.cols, term.rows, onOutput, this.launch);
    } catch (err) {
      if (!this.launch.profile || !hasErrorCode(err, 'unknown_profile')) throw err;
      term.write(`${DIM}${errorMessage(err)} — using the default shell.${RESET}\r\n`);
      return spawnPane(term.cols, term.rows, onOutput, { cwd: this.launch.cwd ?? null });
    }
  }

  private readonly onContainerResize = debounce(() => {
    if (this.disposed) return;
    this.fit.fit();
    const { cols, rows } = this.term;
    if (this.pane !== undefined && this.grid.update(cols, rows)) {
      void resizePane(this.pane, cols, rows).catch(() => undefined);
    }
  }, RESIZE_DEBOUNCE_MS);

  /** Output can arrive before `spawnPane` resolves; hold those acks until the id is known. */
  private ack(bytes: number): void {
    this.pendingAck += bytes;
    this.flushPendingAck();
  }

  private flushPendingAck(): void {
    if (this.pane === undefined || this.pendingAck === 0 || this.disposed) return;
    const bytes = this.pendingAck;
    this.pendingAck = 0;
    void ackPane(this.pane, bytes).catch(() => undefined);
  }
}
