/**
 * The input box over a local pane's empty prompt: Lumen's editor in place of the shell's
 * line editor. The text goes to the real shell on Enter. See `routing.ts` for when the box
 * has the prompt; everything that types at a prompt must ask {@link InputBox.active} first.
 */

import { legible } from '../design/color';
import type { IDisposable, Terminal } from '@xterm/xterm';
import { promptRows } from '../blocks/blockLayout';
import type { BlockModel, LineMarker } from '../blocks/blockModel';
import { promptText, typedCommand } from '../blocks/blockText';
import type { BoxArea } from '../blocks/blockView';
import type { Settings } from '../ipc';
import { dockLine, FACTS, GAP_ROWS, type PageGeometry } from '../page/headings';
import { OS } from '../platform';
import { fontStack } from '../terminal/config';
import { needsPasteWarning, sanitizePaste } from '../terminal/paste';
import type { Theme } from '../themes/types';
import type { BoxEditor, EditorHost, HoverPart } from './editor';
import { placeBox, placeFrame } from './placement';
import { Recall } from './recall';
import { MIN_ROOM, PromptOwner } from './routing';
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
  /** It appeared, left, moved or grew. */
  onMoved(): void;
}

// Control characters other than tab and newline have no place in a command.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\x00-\x08\x0b-\x1f\x7f\x80-\x9f]/g;

/** Without a frame for this long, update anyway. */
const NO_FRAME_MS = 50;

/** The page's frame: its edge, and the space between edge and text. */
const EDGE = 2;
const PAD = 9;
/** The row below the frame (folder, branch…), with the space above it. */
const FOOTER = 28;
/** Space between the output above and the frame. */
const ABOVE = 10;

const clean = (text: string) => sanitizePaste(text).replace(/\r\n?/g, '\n').replace(CONTROL, '');

export class InputBox {
  private readonly el = document.createElement('div');
  /** The shell's own prompt, above the frame on the page. */
  private readonly promptEl = document.createElement('div');
  private readonly frameEl = document.createElement('div');
  private readonly body = document.createElement('div');
  private readonly runButton = document.createElement('button');
  private readonly hint = document.createElement('span');
  /** Below the frame on the page; the pane fills it. */
  readonly footer = document.createElement('div');
  /** The strip at the bottom of the pane in the minimal look. */
  private readonly dock = document.createElement('div');
  /** Says in the strip that a command runs, while there is no input line. */
  private readonly idleEl = document.createElement('div');
  private page: PageGeometry | null = null;
  private failed = false;
  private area: BoxArea | null = null;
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
    private readonly parent: HTMLElement,
    look: { theme: Theme; settings: Settings },
    private readonly deps: InputBoxDeps,
  ) {
    this.look = look;
    this.recall = new Recall(() => deps.history());
    this.el.className = 'absolute z-[11] hidden';
    this.el.dataset.testid = 'input-box';
    this.build();
    parent.append(this.dock, this.el);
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

  /** The shell's own prompt can be covered: the box has it, or will once its code is loaded and
   * the prompt has settled. */
  get hidesPrompt(): boolean {
    if (this.active) return true;
    const { model } = this.deps;
    return (
      this.wanted &&
      !this.failed &&
      this.owner.owner !== 'shell' &&
      this.deps.live() &&
      !model.typedAtPrompt &&
      !this.deps.broadcasting() &&
      this.room() >= MIN_ROOM
    );
  }

  /** The pixels it covers, from the top of the pane; `null` without the prompt. */
  get covered(): BoxArea | null {
    return this.active ? this.area : null;
  }

  /** Draws it as the framed line of the notebook page, or (`null`) right over the prompt. */
  setPage(page: PageGeometry | null): void {
    if (page === this.page) return;
    this.page = page;
    this.font = '';
    const framed = page !== null;
    this.el.classList.toggle('lumen-framed', framed);
    const docked = page?.dock !== undefined;
    this.runButton.hidden = !framed || docked;
    this.footer.hidden = !framed;
    this.promptEl.hidden = true;
    this.setDocked(docked);
    if (!framed) this.unframe();
    this.applyColours();
    this.schedule();
  }

  /** Moves the input line into the strip at the bottom, or back over the prompt. */
  private setDocked(on: boolean): void {
    const { dock, el, footer, idleEl } = this;
    if (on === el.classList.contains('lumen-docked')) return;
    el.classList.toggle('lumen-docked', on);
    if (on) {
      Object.assign(el.style, { left: '', top: '', width: '', clipPath: '' });
      dock.append(footer, el, idleEl);
    } else {
      el.append(footer);
      this.parent.append(el);
    }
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
    this.dock.remove();
  }

  private build(): void {
    const { el, promptEl, frameEl, body, runButton, footer } = this;
    promptEl.className = 'lumen-prompt';
    promptEl.dataset.testid = 'shell-prompt';
    promptEl.title = 'Your shell’s own prompt';
    promptEl.hidden = true;
    promptEl.addEventListener('mousedown', (e) => {
      e.preventDefault(); // the text keeps the keyboard
    });
    frameEl.className = 'lumen-frame';
    body.className = 'lumen-frame-body';
    runButton.type = 'button';
    runButton.className = 'lumen-run';
    runButton.title = 'Run (Enter)';
    runButton.textContent = 'Run';
    runButton.hidden = true;
    runButton.addEventListener('mousedown', (e) => {
      e.preventDefault(); // the text keeps the keyboard
    });
    runButton.addEventListener('click', () => {
      this.submit();
    });
    footer.hidden = true;
    footer.className = 'lumen-frame-footer';
    this.dock.className = 'lumen-dock';
    this.dock.hidden = true;
    this.dock.dataset.testid = 'dock';
    this.idleEl.className = 'lumen-idle';
    this.hint.className = 'lumen-hint';
    this.hint.setAttribute('aria-hidden', 'true');
    this.hint.hidden = true;
    frameEl.append(this.hint, body, runButton);
    el.append(promptEl, frameEl, footer);
  }

  /** Shown while nothing is typed; only on the page. */
  setHint(text: string): void {
    this.hint.textContent = text;
    this.showHint();
  }

  private showHint(): void {
    this.hint.hidden = !this.empty;
  }

  /** Columns for typing: on the page the box covers the prompt and has them all. */
  private room(): number {
    return this.term.cols - (this.page ? 0 : (this.deps.model.prompt?.input?.x ?? 0));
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

  /** Nothing is typed in the box. */
  get empty(): boolean {
    return (this.editor?.text ?? '') === '';
  }

  /** Runs what is in the box. */
  submit(): void {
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
        // A prompt drawn again (Ctrl+L, a resize) has no mark for a moment. That is not `empty`,
        // which the box may survive for `REDRAW_MS`, but it is no reason to give up at once.
        busy: !deps.live() || model.running !== undefined,
        altScreen: buf.type === 'alternate',
        broadcast: deps.broadcasting(),
        room: this.room(),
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
    const { page, dock } = this;
    dock.hidden = page?.dock === undefined || buf.type === 'alternate';
    if (page?.dock !== undefined) this.drawDock(page, page.dock, model.running !== undefined);
    if (this.active && input) this.place(input.marker.line - buf.viewportY, input.x);
    if (this.owner.owner !== before) this.deps.onMoved();
  }

  /** Fetches the editor's code once; until then the shell has the prompt. */
  private load(): void {
    if (this.loading) return;
    this.loading = true;
    import('./editor')
      .then(({ BoxEditor }) => {
        if (this.disposed) return;
        this.editor = new BoxEditor(this.body, this.host());
        this.schedule();
      })
      .catch((err: unknown) => {
        console.warn('[lumen] input box unavailable:', err);
        this.failed = true;
        this.deps.onMoved();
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
        this.showHint();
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
    if (this.page?.dock !== undefined) {
      this.placeInDock(this.page);
      return;
    }
    const screen = term.element?.querySelector<HTMLElement>('.xterm-screen');
    if (!screen || !editor) return;
    const rect = screen.getBoundingClientRect();
    const box = this.parent.getBoundingClientRect();
    const cellWidth = rect.width / term.cols;
    const cellHeight = rect.height / term.rows;
    if (cellWidth === 0) return;
    if (this.page) {
      this.placeOnPage(this.page, row, rect, box, cellHeight);
      return;
    }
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
    const covered = rect.top - box.top + p.top;
    this.cover(covered, covered, el.offsetHeight);
    // Several lines may cover output or the error card below.
    el.classList.toggle('lumen-box-tall', editor.view.contentHeight > cellHeight * 1.5);
  }

  /** The strip's own parts; it is there whoever has the prompt. */
  private drawDock(page: PageGeometry, height: number, running: boolean): void {
    const { dock, idleEl } = this;
    const { settings } = this.look;
    const line = dockLine(settings.fontSize);
    const key = `${String(height)}|${String(page.rule)}|${String(page.text)}|${settings.fontFamily}|${String(settings.fontSize)}`;
    if (dock.dataset.key !== key) {
      dock.dataset.key = key;
      dock.style.minHeight = `${String(height)}px`;
      dock.style.setProperty('--rule', `${String(page.rule)}px`);
      dock.style.setProperty('--text', `${String(page.text)}px`);
      this.footer.style.height = `${String(FACTS)}px`;
      Object.assign(idleEl.style, {
        fontSize: `${String(settings.fontSize)}px`,
        lineHeight: `${String(line)}px`,
      });
    }
    idleEl.hidden = this.active || !running;
    if (!idleEl.hidden && idleEl.textContent === '') {
      idleEl.textContent = 'Running. Ctrl+C stops it.';
    }
  }

  /** The input line in the strip, which grows upwards over the output. */
  private placeInDock(page: PageGeometry): void {
    const { dock, editor, parent } = this;
    if (!editor) return;
    const line = dockLine(this.look.settings.fontSize);
    this.applyPageFont(page, line);
    const box = parent.getBoundingClientRect();
    const most = Math.max(line, box.height - (page.dock ?? 0) - line);
    this.body.style.maxHeight = `${String(Math.round(most))}px`;
    const top = Math.round(dock.getBoundingClientRect().top - box.top);
    this.cover(top, top, Math.round(box.height) - top);
  }

  /** The framed box over all lines of the prompt, from the page's left line to the last column.
   * What the shell printed there goes above the frame. */
  private placeOnPage(
    page: PageGeometry,
    row: number,
    rect: DOMRect,
    box: DOMRect,
    cellHeight: number,
  ): void {
    const { term, el, editor, deps } = this;
    const { prompt } = deps.model;
    if (!editor || !prompt?.input) return;
    this.applyPageFont(page, cellHeight);
    const buf = term.buffer.active;
    const rows = promptRows(prompt, row + buf.viewportY + 1);
    if (!rows) return;
    const px = (n: number) => `${String(Math.round(n))}px`;
    const shown = promptText((y) => buf.getLine(y), rows.top, {
      line: prompt.input.marker.line,
      x: prompt.input.x,
    });
    const above = shown === '' ? 0 : Math.round(cellHeight);
    this.promptEl.hidden = above === 0;
    if (this.promptEl.textContent !== shown) this.promptEl.textContent = shown;
    const around = above + 2 * (EDGE + PAD) + FOOTER;
    const most = Math.max(cellHeight, box.height - around);
    const height = Math.min(editor.view.contentHeight, most) + around;
    const natural =
      rect.top -
      box.top +
      (rows.top - buf.viewportY) * cellHeight +
      (rows.rows > GAP_ROWS ? ABOVE : 0);
    const { top, clip } = placeFrame(natural, height, box.height, row < term.rows);
    const { style } = el;
    style.left = px(page.rule);
    style.top = px(top);
    style.width = px(rect.right - box.left - page.rule);
    style.clipPath = clip > 0 ? `inset(0 0 ${px(clip)} 0)` : '';
    this.body.style.maxHeight = px(most);
    this.cover(top, top + above, height);
  }

  /** Undoes what only the page sets. */
  private unframe(): void {
    this.el.style.clipPath = '';
    this.body.style.maxHeight = '';
    this.frameEl.style.padding = '';
  }

  private cover(top: number, line: number, height: number): void {
    const bottom = top + height;
    const { area } = this;
    if (area?.top === top && area.line === line && area.bottom === bottom) return;
    this.area = { top, line, bottom };
    this.deps.onMoved();
  }

  /** On the page the text has a line of its own: a little larger, at its natural width. */
  private applyPageFont(page: PageGeometry, cellHeight: number): void {
    const { settings } = this.look;
    const key = `page|${settings.fontFamily}|${String(settings.fontSize)}|${String(cellHeight)}|${String(page.text)}`;
    if (key === this.font) return;
    this.font = key;
    Object.assign(this.el.style, {
      fontFamily: fontStack(settings.fontFamily),
      fontSize: `${String(settings.fontSize + 1)}px`,
      lineHeight: `${String(cellHeight)}px`,
      letterSpacing: 'normal',
      maxHeight: '',
    });
    Object.assign(this.promptEl.style, {
      height: `${String(Math.round(cellHeight))}px`,
      fontSize: `${String(settings.fontSize)}px`,
    });
    if (page.dock !== undefined) {
      this.frameEl.style.padding = `0 ${String(page.rule)}px 0 ${String(page.text)}px`;
      this.editor?.view.requestMeasure();
      return;
    }
    this.frameEl.style.padding = `${String(PAD)}px 10px ${String(PAD)}px ${String(page.text - page.rule - EDGE)}px`;
    this.editor?.view.requestMeasure();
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
    ink('--box-command', this.page ? t.blue : t.green);
    ink('--box-string', t.yellow);
    ink('--box-keyword', t.magenta);
    ink('--box-variable', t.cyan);
    ink('--box-flag', this.page ? t.magenta : t.blue);
    ink('--box-comment', t.brightBlack);
  }
}
