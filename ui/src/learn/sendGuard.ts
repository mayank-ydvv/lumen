/** Holds Enter back until the danger shield has looked at the command. Every way Lumen runs
 * a command goes through one of these. It never locks anyone out: when the check fails or
 * takes too long, the command runs. */

import type { DangerRule } from '../ipc/learn';

/** Longest a command waits for the check. */
export const CHECK_MS = 100;

export interface GuardDeps {
  /** The shield is on, and can work in this pane. */
  enabled(): boolean;
  check(command: string): Promise<DangerRule[]>;
  /** Shows the dangers; whether to run it anyway. */
  ask(command: string, dangers: DangerRule[]): Promise<boolean>;
  /** Handles a key pressed during the check, as if it was pressed now. */
  replay(data: string): void;
}

/** What is about to run. */
export interface Send {
  /** The command lines, read after `wait` ms: there is more than one with broadcast input. */
  commands(): readonly string[];
  wait?: number;
  /** Sends it. */
  go(): void;
  /** The person said no. */
  cancelled?(): void;
}

export class SendGuard {
  /** Keys pressed during the check; `null` when there is none. */
  private held: string[] | null = null;
  private disposed = false;

  constructor(private readonly deps: GuardDeps) {}

  get busy(): boolean {
    return this.held !== null;
  }

  /** Keeps a key for after the check. Returns whether it did. */
  hold(data: string): boolean {
    this.held?.push(data);
    return this.held !== null;
  }

  /** Runs `send` at once, or after the check. Refused (returns false) during another one. */
  send(send: Send): boolean {
    if (this.held) return false;
    if (!this.deps.enabled()) {
      send.go();
      return true;
    }
    this.held = [];
    void this.decide(send).then((run) => {
      const keys = this.held ?? [];
      this.held = null;
      if (this.disposed) return;
      if (!run) {
        send.cancelled?.();
        return;
      }
      send.go();
      // One of them may be the next Enter: it holds the rest again.
      for (const key of keys) if (!this.hold(key)) this.deps.replay(key);
    });
    return true;
  }

  dispose(): void {
    this.disposed = true;
  }

  private async decide(send: Send): Promise<boolean> {
    const { wait = 0 } = send;
    if (wait > 0) await sleep(wait);
    const lines = [...new Set(send.commands())].filter((c) => c.trim() !== '');
    if (lines.length === 0 || this.disposed) return true;
    const found = await Promise.race([
      Promise.all(lines.map((line) => this.deps.check(line))).catch(() => []),
      sleep(CHECK_MS - wait).then(() => []),
    ]);
    const at = found.findIndex((f) => f.length > 0);
    const first = found[at];
    if (first === undefined) return true;
    return this.deps.ask(lines[at] ?? '', first);
  }
}

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
