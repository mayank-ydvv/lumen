/**
 * Lumen's end of the conversation with one page of a plugin. Everything that comes in is
 * untrusted: calls are matched against a fixed list, checked for their size and for the right
 * moment, and the core is asked for the permission every time.
 */
import { errorMessage } from '../ipc';
import type { PluginPermission } from '../ipc/plugins';

export interface LastCommand {
  command: string;
  output: string;
  exit: number | null;
}

/** What a page can cause, once it was checked. */
export interface Effects {
  may: (permission: PluginPermission) => Promise<boolean>;
  /** The last command of the terminal in front. Throws with a reason. */
  lastCommand: () => LastCommand | null;
  /** Puts text at the prompt. Throws with a reason. */
  insert: (text: string) => void;
  notify: (text: string) => void;
  openPanel: () => void;
  /** Moves the keyboard out of the page. */
  leave: () => void;
  /** Ends the plugin's pages. */
  stop: (why: string) => void;
}

export interface Page {
  kind: 'main' | 'panel';
  post: (message: object) => void;
  /** The keyboard is in the page. */
  focused: () => boolean;
}

const MOST_TEXT = 4096;
const MOST_NOTE = 300;
/** A command that takes longer is taken for a loop, and the plugin is stopped. */
export const RUN_MS = 60_000;
/** More than this many messages in a second is not a conversation. */
const MOST_PER_SECOND = 200;

interface Message {
  type: string;
  id: number;
  name: string;
  args: { text?: unknown };
  run: number;
  error?: unknown;
}

function parse(data: unknown): Message | null {
  if (typeof data !== 'object' || data === null) return null;
  const m = data as Record<string, unknown>;
  if (m.lumen !== 1 || typeof m.type !== 'string') return null;
  const args = typeof m.args === 'object' && m.args !== null ? m.args : {};
  return {
    type: m.type,
    id: typeof m.id === 'number' ? m.id : -1,
    name: typeof m.name === 'string' ? m.name : '',
    args,
    run: typeof m.run === 'number' ? m.run : -1,
    error: m.error,
  };
}

export class Bridge {
  private ready = false;
  private theme: object | undefined;
  private nextRun = 1;
  private waiting: { run: number; command: string }[] = [];
  private readonly running = new Map<number, ReturnType<typeof setTimeout>>();
  private second = 0;
  private count = 0;

  constructor(
    private readonly page: Page,
    private readonly effects: Effects,
  ) {}

  dispose(): void {
    for (const timer of this.running.values()) clearTimeout(timer);
    this.running.clear();
    this.waiting = [];
    this.ready = false;
  }

  /** Runs one of the plugin's commands, as soon as its code is ready. */
  run(command: string): void {
    const run = this.nextRun++;
    this.running.set(
      run,
      setTimeout(() => {
        this.running.delete(run);
        this.effects.stop('Its command took longer than a minute.');
      }, RUN_MS),
    );
    if (this.ready) this.page.post({ lumen: 1, type: 'run', run, command });
    else this.waiting.push({ run, command });
  }

  setTheme(theme: object): void {
    this.theme = theme;
    if (this.ready) this.page.post({ lumen: 1, type: 'theme', theme });
  }

  /** A message from the page. O(1) beside what the call does. */
  receive(data: unknown, now = Date.now()): void {
    const second = Math.floor(now / 1000);
    if (second !== this.second) {
      this.second = second;
      this.count = 0;
    }
    if (++this.count > MOST_PER_SECOND) {
      if (this.count === MOST_PER_SECOND + 1) this.effects.stop('It sent too many messages.');
      return;
    }
    const message = parse(data);
    if (!message) return;
    switch (message.type) {
      case 'ready':
        this.ready = true;
        if (this.theme) this.setTheme(this.theme);
        for (const { run, command } of this.waiting.splice(0)) {
          this.page.post({ lumen: 1, type: 'run', run, command });
        }
        break;
      case 'done':
        this.ended(message);
        break;
      case 'broken':
        this.effects.stop('Its script has a mistake and can’t start.');
        break;
      case 'leave':
        if (this.page.focused()) this.effects.leave();
        break;
      case 'call':
        void this.answer(message);
        break;
    }
  }

  private ended({ run, error }: Message): void {
    const timer = this.running.get(run);
    if (timer === undefined) return;
    clearTimeout(timer);
    this.running.delete(run);
    if (typeof error === 'string') this.effects.notify(error.slice(0, MOST_NOTE));
  }

  private async answer({ id, name, args }: Message): Promise<void> {
    try {
      const value = await this.call(name, args.text);
      this.page.post({ lumen: 1, type: 'answer', id, value: value ?? null });
    } catch (err) {
      this.page.post({ lumen: 1, type: 'answer', id, error: errorMessage(err) });
    }
  }

  private async call(name: string, text: unknown): Promise<unknown> {
    switch (name) {
      case 'lastCommand':
        await this.allow('read');
        return this.effects.lastCommand();
      case 'insert':
        if (typeof text !== 'string' || text === '' || text.length > MOST_TEXT) {
          throw new Error('Give a text of up to 4096 characters.');
        }
        // Else a page could swap the text under someone about to press Enter.
        if (this.running.size === 0 && !this.page.focused()) {
          throw new Error('Text can be inserted only from a command or a click in the panel.');
        }
        await this.allow('write');
        this.effects.insert(text);
        return null;
      case 'notify':
        if (typeof text !== 'string') throw new Error('Give a text.');
        this.effects.notify(text.slice(0, MOST_NOTE));
        return null;
      case 'openPanel':
        if (this.running.size === 0) throw new Error('Only a command can open the panel.');
        this.effects.openPanel();
        return null;
      default:
        throw new Error('There is no such call.');
    }
  }

  private async allow(permission: PluginPermission): Promise<void> {
    if (this.page.kind === 'main' && this.running.size === 0) {
      throw new Error('This works only while one of the plugin’s commands runs.');
    }
    if (!(await this.effects.may(permission))) {
      const word = permission === 'read' ? 'pty.read' : 'pty.write';
      throw new Error(`The plugin has no "${word}" permission.`);
    }
  }
}
