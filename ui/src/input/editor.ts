/** The CodeMirror editor inside the input box. Loaded after the first prompt, so startup
 * never waits for it. */

import {
  deleteCharBackward,
  deleteCharForward,
  history,
  historyKeymap,
  insertNewline,
  isolateHistory,
  redo,
  standardKeymap,
  undo,
} from '@codemirror/commands';
import { HighlightStyle, StreamLanguage, syntaxHighlighting } from '@codemirror/language';
import { shell } from '@codemirror/legacy-modes/mode/shell';
import { EditorSelection, EditorState, Prec, type Extension } from '@codemirror/state';
import { drawSelection, EditorView, hoverTooltip, keymap, type KeyBinding } from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { controlByte } from './routing';
import { suggestions, type Suggest } from './suggestions';

/** What the box does outside the editor. */
export interface EditorHost {
  mac: boolean;
  /** Runs what is typed. */
  submit(): void;
  /** Sends a control key to the shell and keeps the box (Ctrl+C, Ctrl+L…). */
  control(byte: string): void;
  /** Gives the text to the shell's own editor, followed by `then`. */
  handOver(then?: string): void;
  older(): void;
  newer(): void;
  searchHistory(): void;
  /** What can come after the text before the cursor. */
  suggest: Suggest;
  /** Explains the part of the text at the pointer; `null` for none. */
  explain(text: string, at: number): Promise<HoverPart | null>;
  /** The text or the cursor changed. */
  cursor(text: string, at: number): void;
  /** Pasted or dropped text; the host decides whether it goes in. */
  paste(text: string): void;
  /** Whether several lines can be sent as one command. */
  multiline(): boolean;
  /** Text selected in the terminal, for Copy when nothing is selected in the box. */
  terminalSelection(): string;
  scroll(lines: number): void;
  /** The text or the size changed; `typed` when the person edited it. */
  changed(typed: boolean): void;
}

/** An explanation and the text it belongs to. */
export interface HoverPart {
  start: number;
  end: number;
  dom: HTMLElement;
}

const STYLE = HighlightStyle.define([
  { tag: tags.string, color: 'var(--box-string)' },
  { tag: [tags.keyword, tags.operatorKeyword], color: 'var(--box-keyword)' },
  { tag: tags.standard(tags.variableName), color: 'var(--box-command)' },
  { tag: [tags.definition(tags.variableName), tags.variableName], color: 'var(--box-variable)' },
  { tag: [tags.attributeName, tags.number, tags.atom], color: 'var(--box-flag)' },
  { tag: tags.comment, color: 'var(--box-comment)' },
]);

/** Sits on the terminal's grid: no padding of its own, one line per row. */
const THEME = EditorView.theme({
  '&': { color: 'inherit', background: 'transparent', maxHeight: 'inherit' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': {
    fontFamily: 'inherit',
    lineHeight: 'inherit',
    fontVariantLigatures: 'none',
    overflowX: 'hidden',
  },
  '.cm-content': { padding: '0', caretColor: 'transparent' },
  '.cm-line': { padding: '0' },
  '.cm-cursor': { borderLeft: '2px solid var(--box-cursor)', marginLeft: '0' },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground': {
    background: 'var(--box-selection) !important',
  },
});

export class BoxEditor {
  readonly view: EditorView;
  private readonly extensions: Extension;
  /** Text removed by Ctrl+K, U or W, for Ctrl+Y. */
  private killed = '';

  constructor(
    parent: HTMLElement,
    private readonly host: EditorHost,
  ) {
    this.extensions = [
      suggestions(host.suggest, () => {
        host.handOver('\t');
      }),
      Prec.high(keymap.of(this.keys())),
      history(),
      keymap.of([...standardKeymap, ...historyKeymap]),
      Prec.lowest(EditorView.domEventHandlers({ keydown: (e) => this.otherKey(e) })),
      EditorView.domEventHandlers({
        paste: (e) => this.take(e, e.clipboardData),
        drop: (e) => this.take(e, e.dataTransfer),
        copy: (e, view) => this.copyFromTerminal(e, view),
        wheel: (e, view) => this.wheel(e, view),
      }),
      hoverTooltip(
        async (view, pos, side) => {
          const { doc } = view.state;
          const part = await host.explain(doc.toString(), side < 0 ? pos - 1 : pos);
          if (!part || view.state.doc !== doc) return null;
          return { pos: part.start, end: part.end, create: () => ({ dom: part.dom }) };
        },
        { hoverTime: 250, hideOnChange: true },
      ),
      EditorView.updateListener.of((u) => {
        if (u.docChanged || u.selectionSet) {
          host.cursor(this.text, u.state.selection.main.head);
        }
        if (u.docChanged || u.geometryChanged) {
          host.changed(
            u.transactions.some((t) => t.isUserEvent('input') || t.isUserEvent('delete')),
          );
        }
      }),
      EditorView.lineWrapping,
      EditorView.contentAttributes.of({
        'aria-label': 'Command input',
        autocapitalize: 'off',
        autocorrect: 'off',
        spellcheck: 'false',
      }),
      drawSelection(),
      StreamLanguage.define(shell),
      syntaxHighlighting(STYLE),
      THEME,
    ];
    this.view = new EditorView({ parent, state: this.fresh('') });
  }

  get text(): string {
    return this.view.state.doc.toString();
  }

  /** Empties the editor, with nothing left to undo. */
  clear(): void {
    this.view.setState(this.fresh(''));
  }

  /** Replaces everything (can be undone); the cursor goes to the end. */
  fill(text: string): void {
    const { state } = this.view;
    this.view.dispatch({
      changes: { from: 0, to: state.doc.length, insert: text },
      selection: EditorSelection.cursor(state.toText(text).length),
      scrollIntoView: true,
      // One undo brings back what was typed, even just before.
      annotations: isolateHistory.of('full'),
    });
  }

  insert(text: string): void {
    this.view.dispatch(this.view.state.replaceSelection(text), {
      scrollIntoView: true,
      userEvent: 'input.paste',
    });
  }

  private fresh(doc: string): EditorState {
    return EditorState.create({ doc, extensions: this.extensions });
  }

  private keys(): KeyBinding[] {
    const { host } = this;
    const run = (action: () => void) => () => {
      action();
      return true;
    };
    const control = (byte: string) =>
      run(() => {
        host.control(byte);
      });
    const older = (view: EditorView) => {
      const { doc, selection } = view.state;
      if (doc.lineAt(selection.main.head).number > 1) return false;
      host.older();
      return true;
    };
    const newer = (view: EditorView) => {
      const { doc, selection } = view.state;
      if (doc.lineAt(selection.main.head).number < doc.lines) return false;
      host.newer();
      return true;
    };
    const newline = (view: EditorView) => !host.multiline() || insertNewline(view);
    const empty = (view: EditorView) => view.state.doc.length === 0;
    return [
      {
        key: 'Enter',
        run: run(() => {
          host.submit();
        }),
      },
      { key: 'Shift-Enter', run: newline },
      { key: 'Alt-Enter', run: newline },
      { key: 'ArrowUp', run: older },
      { key: 'ArrowDown', run: newer },
      { key: 'Ctrl-p', run: older },
      { key: 'Ctrl-n', run: newer },
      {
        key: 'Ctrl-r',
        run: run(() => {
          host.searchHistory();
        }),
      },
      {
        key: 'Ctrl-c',
        run: (view) => {
          // Off macOS this is also Copy, when something is selected.
          if (!host.mac && !view.state.selection.main.empty) return false;
          host.control('\x03');
          return true;
        },
      },
      {
        key: 'Ctrl-d',
        run: (view) => {
          if (!empty(view)) return deleteCharForward(view) || true;
          host.control('\x04');
          return true;
        },
      },
      {
        key: 'Ctrl-z',
        run: (view) => {
          if (!host.mac && !empty(view)) return undo(view) || true;
          host.control('\x1a');
          return true;
        },
      },
      { key: 'Ctrl-Shift-z', run: redo },
      { key: 'Ctrl-l', run: control('\f') },
      { key: 'Ctrl-a', run: (v) => this.move(v, (line) => line.from) },
      { key: 'Ctrl-e', run: (v) => this.move(v, (line) => line.to) },
      { key: 'Ctrl-b', run: (v) => this.move(v, (_, at) => Math.max(0, at - 1)) },
      { key: 'Ctrl-f', run: (v) => this.move(v, (_, at) => Math.min(v.state.doc.length, at + 1)) },
      { key: 'Ctrl-h', run: deleteCharBackward },
      { key: 'Ctrl-k', run: (v) => this.kill(v, (line, at) => [at, line.to]) },
      { key: 'Ctrl-u', run: (v) => this.kill(v, (line, at) => [line.from, at]) },
      {
        key: 'Ctrl-w',
        run: (v) =>
          this.kill(v, (line, at) => {
            const before = v.state.sliceDoc(line.from, at);
            return [line.from + before.replace(/\S+\s*$/, '').length, at];
          }),
      },
      {
        key: 'Ctrl-y',
        run: run(() => {
          if (this.killed !== '') this.insert(this.killed);
        }),
      },
    ];
  }

  private move(view: EditorView, to: (line: Line, at: number) => number): boolean {
    const at = view.state.selection.main.head;
    view.dispatch({
      selection: EditorSelection.cursor(to(view.state.doc.lineAt(at), at)),
      scrollIntoView: true,
    });
    return true;
  }

  private kill(view: EditorView, range: (line: Line, at: number) => [number, number]): boolean {
    const at = view.state.selection.main.head;
    const [from, to] = range(view.state.doc.lineAt(at), at);
    if (from < to) {
      this.killed = view.state.sliceDoc(from, to);
      view.dispatch({ changes: { from, to }, userEvent: 'delete', scrollIntoView: true });
    }
    return true;
  }

  /** Ctrl keys the box has no use for belong to the shell (Ctrl+T, Ctrl+G, Ctrl+X…): it gets
   * the text and then the key. */
  private otherKey(e: KeyboardEvent): boolean {
    if (!e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || e.isComposing) return false;
    // Off macOS these are the clipboard and select-all, handled by the browser.
    if (!this.host.mac && /^[vx]$/i.test(e.key)) return false;
    const byte = controlByte(e.key);
    if (byte === null) return false;
    this.host.handOver(byte);
    return true;
  }

  private take(e: Event, data: DataTransfer | null): boolean {
    const text = data?.getData('text/plain') ?? '';
    if (text === '') return false;
    e.preventDefault();
    this.host.paste(text);
    return true;
  }

  private copyFromTerminal(e: ClipboardEvent, view: EditorView): boolean {
    if (!view.state.selection.main.empty) return false;
    const text = this.host.terminalSelection();
    if (text === '' || !e.clipboardData) return false;
    e.clipboardData.setData('text/plain', text);
    e.preventDefault();
    return true;
  }

  /** The wheel scrolls the terminal, unless the box itself has more to show. */
  private wheel(e: WheelEvent, view: EditorView): boolean {
    const el = view.scrollDOM;
    if (el.scrollHeight > el.clientHeight + 1) return false;
    const lines = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? e.deltaY : e.deltaY / 20;
    this.host.scroll(Math.sign(lines) * Math.max(1, Math.round(Math.abs(lines))));
    return true;
  }
}

interface Line {
  from: number;
  to: number;
}
