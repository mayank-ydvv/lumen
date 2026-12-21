import { FitAddon } from '@xterm/addon-fit';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { WebglAddon } from '@xterm/addon-webgl';
import { Terminal } from '@xterm/xterm';
import { errorMessage } from '../ipc';
import {
  ackPane,
  binaryStringToBytes,
  killPane,
  onPaneExit,
  resizePane,
  spawnPane,
  writePane,
} from '../ipc/pty';
import { RESIZE_DEBOUNCE_MS, TERMINAL_OPTIONS } from './config';
import { bench } from './frameStats';
import { debounce, GridSize } from './resize';
import { nextFrame, WriteScheduler } from './writeScheduler';

const DIM = '\x1b[2m';
const RED = '\x1b[31m';
const RESET = '\x1b[0m';

/**
 * One terminal pane: an xterm.js instance wired to a shell in a PTY.
 * Components only mount and dispose it.
 */
export class TerminalSession {
  private pane: number | undefined;
  private pendingAck = 0;
  private disposed = false;
  private readonly cleanups: (() => void)[] = [];
  private readonly term: Terminal;
  private readonly fit = new FitAddon();
  private readonly grid = new GridSize();
  private readonly scheduler: WriteScheduler;

  private constructor(private readonly container: HTMLElement) {
    this.term = new Terminal(TERMINAL_OPTIONS);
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
    });
  }

  /** Creates the terminal inside `container` and starts the user's shell. */
  static async open(container: HTMLElement): Promise<TerminalSession> {
    const session = new TerminalSession(container);
    session.mount();
    await session.start();
    return session;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const cleanup of this.cleanups.splice(0)) cleanup();
    this.scheduler.dispose();
    if (this.pane !== undefined) void killPane(this.pane).catch(() => undefined);
    this.term.dispose();
  }

  private mount(): void {
    const { term } = this;
    term.loadAddon(this.fit);
    term.loadAddon(new Unicode11Addon());
    term.unicode.activeVersion = '11';
    term.open(this.container);
    this.loadWebgl();
    this.fit.fit();
    this.grid.update(term.cols, term.rows);

    const observer = new ResizeObserver(this.onContainerResize);
    observer.observe(this.container);
    this.cleanups.push(() => {
      observer.disconnect();
      this.onContainerResize.cancel();
    });
    term.focus();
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
      const pane = await spawnPane(term.cols, term.rows, (data) => {
        this.scheduler.push(data);
      });
      if (this.disposed) {
        void killPane(pane).catch(() => undefined);
        return;
      }
      this.pane = pane;
      this.flushPendingAck();
      const unlisten = await onPaneExit(pane, (code) => {
        term.write(
          `\r\n${DIM}[process exited with code ${code === null ? 'signal' : String(code)}]${RESET}\r\n`,
        );
      });
      this.cleanups.push(unlisten);
      const onData = term.onData((data) => {
        bench?.markInput();
        void writePane(pane, { kind: 'text', data }).catch(() => undefined);
      });
      const onBinary = term.onBinary((data) => {
        void writePane(pane, { kind: 'bytes', data: binaryStringToBytes(data) }).catch(
          () => undefined,
        );
      });
      this.cleanups.push(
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
      term.write(`${RED}Could not start a shell: ${errorMessage(err)}${RESET}\r\n`);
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
