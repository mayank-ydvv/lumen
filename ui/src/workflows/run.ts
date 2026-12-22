/** Runs a workflow's final commands in a pane, one after another. Pure apart from timers:
 * the pane is behind {@link RunPort}. */

import type { BlockState } from '../blocks/blockModel';

export interface RunPort {
  /** Counts new prompts. */
  prompt(): number;
  /** Id of the newest command block; 0 before the first. */
  lastBlock(): number;
  /** States of the commands after that block. */
  since(block: number): BlockState[];
  /** Exit status of the newest command. */
  exit(): number | null;
  /** At an empty prompt, with nothing typed. */
  idle(): boolean;
  /** Runs a command at an idle prompt; `false` when it can't be sent. `refused` is called if
   * it isn't sent after all: the danger shield asked, and the person said no. */
  run(command: string, refused: () => void): boolean;
}

/** Told by the pane what happens in it. */
export interface PaneWatcher {
  /** The shell reported something. */
  changed(): void;
  /** The person typed. */
  typed(): void;
  /** The shell is gone. */
  ended(): void;
}

export interface RunStatus {
  /** Index of the current step. */
  step: number;
  state: 'running' | 'paused' | 'failed' | 'done';
  /** Why it isn't running. */
  note: string | null;
}

/** Shells finish drawing (and turn on bracketed paste) just after the prompt's mark. */
const SETTLE_MS = 80;
const TRIES = 12;

export class WorkflowRun implements PaneWatcher {
  private status: RunStatus = { step: 0, state: 'running', note: null };
  /** Where the pane was when the current step was sent; `null` while it waits to be. */
  private sent: { prompt: number; block: number } | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private tries = 0;
  private readonly listeners = new Set<() => void>();

  constructor(
    readonly name: string,
    readonly commands: readonly string[],
    private readonly port: RunPort,
  ) {}

  readonly snapshot = (): RunStatus => this.status;
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Sends the first step at once; the later ones follow from {@link changed}. */
  start(): void {
    this.send();
  }

  changed(): void {
    const { sent, port, status } = this;
    if (!sent || status.state === 'failed' || status.state === 'done') return;
    const blocks = port.since(sent.block);
    if (port.prompt() === sent.prompt || blocks.includes('running')) return;
    // Back at a prompt: the step is over.
    this.sent = null;
    if (blocks.length === 0) {
      this.set({ state: 'failed', note: 'The shell didn’t run it. Check the command.' });
    } else if (blocks.includes('failed')) {
      const exit = port.exit();
      this.set({
        state: 'failed',
        note: exit === null || exit === 0 ? 'It failed.' : `It failed (exit ${String(exit)}).`,
      });
    } else if (blocks.includes('unknown')) {
      this.set({ state: 'failed', note: 'The shell didn’t say whether it worked.' });
    } else if (status.step + 1 === this.commands.length) {
      this.set({ state: 'done', note: null });
    } else {
      this.set({ step: status.step + 1 });
      if (status.state === 'running') this.sendSoon();
    }
  }

  typed(): void {
    if (this.status.state !== 'running') return;
    clearTimeout(this.timer);
    const last = this.sent !== null && this.status.step + 1 === this.commands.length;
    // Answering the last step holds nothing up.
    if (!last) this.pause('You typed here, so the next step waits for you.');
  }

  ended(): void {
    clearTimeout(this.timer);
    if (this.status.state !== 'done') this.set({ state: 'failed', note: 'The shell ended.' });
  }

  /** Goes on after a pause, or tries the failed step again. */
  resume(): void {
    if (this.status.state !== 'paused' && this.status.state !== 'failed') return;
    this.set({ state: 'running', note: null });
    if (this.sent) this.changed();
    else this.sendSoon();
  }

  /** Sends nothing more. A running command is left alone. */
  stop(): void {
    clearTimeout(this.timer);
    this.sent = null;
    this.set({ state: 'done', note: null });
  }

  private sendSoon(): void {
    this.tries = 0;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.send();
    }, SETTLE_MS);
  }

  private send(): void {
    const command = this.commands[this.status.step];
    if (command === undefined || this.status.state !== 'running') return;
    const { port } = this;
    if (!port.idle()) {
      if (++this.tries >= TRIES) {
        this.pause('It needs an empty prompt to go on.');
        return;
      }
      this.timer = setTimeout(() => {
        this.send();
      }, SETTLE_MS);
      return;
    }
    const at = { prompt: port.prompt(), block: port.lastBlock() };
    this.sent = at;
    const refused = () => {
      this.sent = null;
      if (this.status.state === 'running') this.pause('You stopped this step.');
    };
    if (!port.run(command, refused)) {
      this.sent = null;
      this.set({
        state: 'failed',
        note: 'This shell would run its lines one by one. Make each line a step.',
      });
    }
  }

  private pause(note: string): void {
    this.set({ state: 'paused', note });
  }

  private set(next: Partial<RunStatus>): void {
    this.status = { ...this.status, ...next };
    for (const listener of this.listeners) listener();
  }
}
