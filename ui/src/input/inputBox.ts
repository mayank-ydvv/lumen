/**
 * The input box over a local pane's empty prompt: Lumen's editor in place of the shell's
 * line editor. The text goes to the real shell on Enter. See `routing.ts` for when the box
 * has the prompt; everything that types at a prompt must ask {@link InputBox.active} first.
 */

import { legible } from '../design/color';
import type { IDisposable, Terminal } from '@xterm/xterm';
import type { BlockModel, LineMarker } from '../blocks/blockModel';
import { typedCommand } from '../blocks/blockText';
import type { Settings } from '../ipc';
import { OS } from '../platform';
import { fontStack } from '../terminal/config';
import { needsPasteWarning, sanitizePaste } from '../terminal/paste';
import type { Theme } from '../themes/types';
import type { BoxEditor, EditorHost, HoverPart } from './editor';
import { placeBox } from './placement';
import { Recall } from './recall';
import { PromptOwner } from './routing';
import type { Suggest } from './suggestions';

export interface InputBoxDeps {
  model: BlockModel<LineMarker>;
  /** The shell runs and can be typed to. */
  live(): boolean;
  /** Sends keys to this pane's shell. */
  send(data: string): void;
  /** Runs a command once the danger shield let it pass; `false` while it checks another. */
  guard(command: string, go: () => void, cancelled: () => void): boolean;
  broadcasting(): boolean;
  /** Past commands, newest first. */
  history(): Promise<string[]>;
  searchHistory(): void;
  /** Autocomplete; answers for an older text are dropped. */
  suggest: Suggest;
  /** Explains the part of a command at an offset. */
  explain(text: string, at: number): Promise<HoverPart | null>;
  /** The text or the cursor in the box changed; empty text when the box is gone. */
  onCursor(text: string, at: number): void;
  /** The person typed in the box. */
  onTyping(): void;
  /** Several lines that would each run: ask first. */
  onRiskyPaste(text: string): void;
}

// Control characters other than tab and newline have no place in a command.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\x00-\x08\x0b-\x1f\x7f\x80-\x9f]/g;

/** Without a frame for this long, update anyway. */
const NO_FRAME_MS = 50;

const clean = (text: string) => sanitizePaste(text).replace(/\r\n?/g, '\n').replace(CONTROL, '');

export class InputBox {
  private readonly el = document.createElement('div');
  private readonly owner = new PromptOwner();
  private readonly recall: Recall;
  private readonly subscriptions: IDisposable[] = [];
  private editor: BoxEditor | undefined;
  private loading = false;
  private wanted = false;
  /** The shield looks at the box's text; keys go to the terminal, which holds them. */
  private checking = false;
  private disposed = false;
  private frame = 0;
  private fallback: ReturnType<typeof setTimeout> | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** Font size, family and extra letter spacing last applied. */
  private font = '';
  private look: { theme: Theme; settings: Settings };

  constructor(
    private readonly term: Terminal,
    parent: HTMLElement,
    look: { theme: Theme; settings: Settings },
    private readonly deps: InputBoxDeps,
  ) {
    this.look = look;
    this.recall = new Recall(() => deps.history());
    this.el.className = 'absolute z-[11] hidden';
    this.el.dataset.testid = 'input-box';
    parent.append(this.el);
    const redraw = () => {
      this.schedule();
    };
    this.subscriptions.push(
      term.onRender(redraw),
      term.onCursorMove(redraw),
      term.onScroll(redraw),
      term.onResize(redraw),
      term.buffer.onBufferChange(redraw),
    );
    term.textarea?.addEventListener('focus', this.onTerminalFocus);
    this.applyColours();
  }

  /** What is typed in the box; empty when it doesn't have the prompt. */
  get text(): string {
    return this.active ? (this.editor?.text ?? '') : '';
  }

  /** The box has the prompt: text must go here, not to the shell. */
  get active(): boolean {
    return this.owner.owner === 'box';
  }

  setLook(look: { theme: Theme; settings: Settings }): void {
    this.look = look;
    this.font = '';
    this.applyColours();
    this.schedule();
  }

  /** Switches the box on or off for this pane. */
  setEnabled(on: boolean): void {
    this.wanted = on;
    if (!on && this.active) this.handOver();
    this.schedule();
  }

  /** Something that decides ownership may have changed. */
  refresh(): void {
    this.schedule();
  }

  focus(): void {
    this.editor?.view.focus();
  }

  /** Replaces the text with a command to look at, without running it. */
  fill(command: string): void {
    this.editor?.fill(clean(command));
    this.focus();
  }

  /** Adds pasted text at the cursor, or asks when its lines would run one by one. */
  paste(text: string): void {
    const tidy = clean(text);
    const ctx = { bracketed: this.multiline(), altScreen: false };
    if (needsPasteWarning(tidy, ctx)) {
      this.deps.onRiskyPaste(tidy);
      return;
    }
    this.editor?.insert(this.multiline() ? tidy : tidy.replace(/\n+$/, ''));
    this.focus();
  }

  /** Keys that reached the terminal although the box has the prompt. */
  redirect(data: string): void {
    if (/^[^\p{Cc}]+$/u.test(data)) {
      this.editor?.insert(data);
      this.focus();
    } else {
      this.handOver(data);
    }
  }

  /** An empty prompt with nothing in the box: a command can be run for the user. */
  get idle(): boolean {
    return this.atEmptyPrompt() && (!this.active || this.editor?.text === '');
  }

  /** Runs a whole command at an idle prompt. Returns whether it is on its way; `refused` is
   * called if it isn't sent after all. */
  run(command: string, refused: () => void): boolean {
    const typed = this.idle ? typedCommand(command, this.multiline()) : null;
    if (typed === null) return false;
    const go = () => {
      if (!this.idle) {
        refused();
        return;
      }
      this.release();
      this.deps.model.noteSubmitted(command);
      this.send(`${typed}\r`);
    };
    return this.deps.guard(command, go, refused);
  }

  /** Gives the prompt and the text to the shell's own editor, then sends `then`. */
  handOver(then = ''): void {
    if (!this.active) return;
    const text = this.editor?.text ?? '';
    const typed = text === '' ? '' : typedCommand(text, this.term.modes.bracketedPasteMode);
    if (typed === null) return;
    this.release();
    this.editor?.clear();
    this.send(typed + then);
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frame);
    clearTimeout(this.fallback);
    clearTimeout(this.timer);
    for (const s of this.subscriptions.splice(0)) s.dispose();
    this.term.textarea?.removeEventListener('focus', this.onTerminalFocus);
    this.editor?.view.destroy();
    this.el.remove();
  }

  private send(data: string): void {
    if (data === '') return;
    this.deps.model.noteTyped(data);
    this.deps.send(data);
  }

  /** The shell has the prompt from this moment: the next key press goes to the terminal, so
   * a password asked for right after Enter can't land in the box. */
  private release(): void {
    this.owner.release();
    this.show(false);
  }

  private submit(): void {
    if (!this.active || !this.editor) return;
    const { text } = this.editor;
    // Never on top of text the shell has: both would run as one line.
    if (!this.atEmptyPrompt()) {
      this.release();
      return;
    }
    const typed = text.trim() === '' ? '' : typedCommand(text, this.multiline());
    if (typed === null) return;
    const done = () => {
      this.checking = false;
      return this.active && this.editor?.text === text;
    };
    this.checking = true;
    this.term.focus();
    const started = this.deps.guard(
      text,
      () => {
        if (!done()) return;
        this.release();
        if (!this.atEmptyPrompt()) return;
        this.editor?.clear();
        this.deps.model.noteSubmitted(text);
        this.send(`${typed}\r`);
      },
      () => {
        if (done()) this.focus();
        else this.term.focus();
      },
    );
    if (!started) this.checking = false;
  }

  private control(byte: string): void {
    if (byte === '\x03') {
      this.editor?.clear();
      this.recall.reset();
    }
    this.term.scrollToBottom();
    // Not typing: after Ctrl+C and Ctrl+L the shell draws an empty prompt again.
    if (byte === '\x03') this.deps.model.noteCancelled();
    this.deps.send(byte);
  }

  private async older(): Promise<void> {
    const current = this.editor?.text ?? '';
    const item = await this.recall.older(current);
    if (!this.active || this.editor?.text !== current) return; // typed on meanwhile
    if (item !== null) this.editor.fill(item);
    // Nothing in Lumen's history yet: the shell may have its own.
    else if (current === '') this.handOver('\x1b[A');
  }

  private newer(): void {
    const item = this.recall.newer();
    if (item !== null) this.editor?.fill(item);
  }

  private multiline(): boolean {
    return this.term.modes.bracketedPasteMode;
  }

  private atEmptyPrompt(): boolean {
    const buf = this.term.buffer.active;
    return (
      this.deps.live() &&
      buf.type === 'normal' &&
      this.deps.model.atEmptyPrompt(buf.baseY + buf.cursorY, buf.cursorX)
    );
  }

  private readonly onTerminalFocus = (): void => {
    // After the click that caused it, so the terminal's own selection still works.
    setTimeout(() => {
      if (this.active && !this.checking && document.activeElement === this.term.textarea) {
        this.focus();
      }
    });
  };

  private schedule(): void {
    if (this.frame !== 0 || this.disposed) return;
    const run = () => {
      cancelAnimationFrame(this.frame);
      clearTimeout(this.fallback);
      this.frame = 0;
      this.update();
    };
    this.frame = requestAnimationFrame(run);
    // Who has the prompt can't wait for a window that isn't being painted.
    this.fallback = setTimeout(run, NO_FRAME_MS);
  }

  private update(): void {
    const { term, deps } = this;
    const { model } = deps;
    const input = model.prompt?.input;
    const buf = term.buffer.active;
    if (this.wanted && model.promptId > 0) this.load();
    const before = this.owner.owner;
    const wait = this.owner.update(
      {
        enabled: this.wanted && this.editor !== undefined,
        prompt: model.promptId,
        empty: this.atEmptyPrompt(),
        typed: model.typedAtPrompt,
        busy: !deps.live() || model.running !== undefined || !input || input.marker.isDisposed,
        altScreen: buf.type === 'alternate',
        broadcast: deps.broadcasting(),
        room: term.cols - (input?.x ?? 0),
      },
      performance.now(),
    );
    clearTimeout(this.timer);
    if (wait !== null) {
      this.timer = setTimeout(() => {
        this.schedule();
      }, wait);
    }
    if (this.owner.owner !== before && this.active) this.recall.reset();
    if (this.active !== (this.el.style.display === 'block')) this.show(this.active);
    if (this.active && input) this.place(input.marker.line - buf.viewportY, input.x);
  }

  /** Fetches the editor's code once; until then the shell has the prompt. */
  private load(): void {
    if (this.loading) return;
    this.loading = true;
    import('./editor')
      .then(({ BoxEditor }) => {
        if (this.disposed) return;
        this.editor = new BoxEditor(this.el, this.host());
        this.schedule();
      })
      .catch((err: unknown) => {
        console.warn('[lumen] input box unavailable:', err);
      });
  }

  private host(): EditorHost {
    return {
      mac: OS === 'macos',
      submit: () => {
        this.submit();
      },
      control: (byte) => {
        this.control(byte);
      },
      handOver: (then) => {
        this.handOver(then);
      },
      older: () => {
        void this.older();
      },
      newer: () => {
        this.newer();
      },
      searchHistory: () => {
        this.deps.searchHistory();
      },
      paste: (text) => {
        this.paste(text);
      },
      suggest: this.deps.suggest,
      explain: (text, at) => this.deps.explain(text, at),
      cursor: (text, at) => {
        this.deps.onCursor(text, at);
      },
      multiline: () => this.multiline(),
      terminalSelection: () => this.term.getSelection(),
      scroll: (lines) => {
        this.term.scrollLines(lines);
      },
      changed: (typed) => {
        if (typed) {
          this.recall.edited();
          this.deps.onTyping();
          this.term.scrollToBottom();
        }
        this.schedule();
      },
    };
  }

  private show(on: boolean): void {
    const { term, el } = this;
    if (on) {
      const focused = document.activeElement === term.textarea;
      el.style.display = 'block';
      // The box has a cursor of its own.
      term.options.cursorInactiveStyle = 'none';
      if (focused) this.focus();
    } else {
      const focused = el.contains(document.activeElement);
      term.options.cursorInactiveStyle = 'outline';
      if (focused) term.focus();
      el.style.display = 'none';
      this.deps.onCursor('', 0);
    }
  }

  private place(row: number, col: number): void {
    const { term, el, editor } = this;
    const screen = term.element?.querySelector<HTMLElement>('.xterm-screen');
    const parent = el.parentElement;
    if (!screen || !parent || !editor) return;
    const rect = screen.getBoundingClientRect();
    const box = parent.getBoundingClientRect();
    const cellWidth = rect.width / term.cols;
    const cellHeight = rect.height / term.rows;
    if (cellWidth === 0) return;
    this.applyFont(cellWidth, cellHeight);
    const { style } = el;
    const p = placeBox(
      { rows: term.rows, cols: term.cols, cellWidth, cellHeight },
      row,
      col,
      editor.view.contentHeight,
    );
    style.left = `${String(rect.left - box.left + p.left)}px`;
    style.top = `${String(rect.top - box.top + p.top)}px`;
    style.width = `${String(p.width)}px`;
    style.maxHeight = `${String(p.maxHeight)}px`;
    el.classList.toggle('lumen-box-lifted', p.lifted);
    // Several lines may cover output or the error card below.
    el.classList.toggle('lumen-box-tall', editor.view.contentHeight > cellHeight * 1.5);
  }

  private applyFont(cellWidth: number, cellHeight: number): void {
    const { settings } = this.look;
    const family = fontStack(settings.fontFamily);
    const size = `${String(settings.fontSize)}px`;
    const key = `${family}|${size}|${String(cellWidth)}|${String(cellHeight)}`;
    if (key === this.font) return;
    this.font = key;
    const canvas = document.createElement('canvas').getContext('2d');
    let natural = cellWidth;
    if (canvas) {
      canvas.font = `${size} ${family}`;
      natural = canvas.measureText('0'.repeat(64)).width / 64;
    }
    Object.assign(this.el.style, {
      fontFamily: family,
      fontSize: size,
      lineHeight: `${String(cellHeight)}px`,
      // The terminal rounds cells to whole pixels; follow it, so text doesn't shift on Enter.
      letterSpacing: `${String(cellWidth - natural)}px`,
    });
    this.editor?.view.requestMeasure();
  }

  private applyColours(): void {
    const t = this.look.theme.terminal;
    const { style } = this.el;
    style.color = t.foreground;
    const set = (name: string, value: string | undefined) => {
      style.setProperty(name, value ?? t.foreground);
    };
    set('--box-bg', t.background);
    set('--box-cursor', t.cursor);
    set('--box-selection', t.selectionBackground);
    const ink = (name: string, color: string | undefined) => {
      set(name, color && legible(color, [t.background], this.look.theme.highContrast ? 7 : 4.5));
    };
    ink('--box-command', t.green);
    ink('--box-string', t.yellow);
    ink('--box-keyword', t.magenta);
    ink('--box-variable', t.cyan);
    ink('--box-flag', t.blue);
    ink('--box-comment', t.brightBlack);
  }
}
