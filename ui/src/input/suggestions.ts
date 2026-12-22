/** The autocomplete list of the input box. Suggestions and their order come from the core. */

import {
  acceptCompletion,
  autocompletion,
  closeCompletion,
  completionStatus,
  currentCompletions,
  moveCompletionSelection,
  selectedCompletionIndex,
  startCompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from '@codemirror/autocomplete';
import { Prec, type Extension } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import type { LineCompletion } from '../ipc/complete';

export type Suggest = (before: string, asked: boolean) => Promise<LineCompletion>;

interface Option extends Completion {
  hits: readonly number[];
}

/** Matched offsets as the start/end pairs CodeMirror marks. O(hits). */
export function ranges(hits: readonly number[]): number[] {
  const out: number[] = [];
  for (const at of hits) {
    if (out.length > 0 && out.at(-1) === at) out[out.length - 1] = at + 1;
    else out.push(at, at + 1);
  }
  return out;
}

async function source(
  context: CompletionContext,
  suggest: Suggest,
): Promise<CompletionResult | null> {
  const { pos, state, explicit } = context;
  const found = await suggest(state.sliceDoc(0, pos), explicit).catch(() => null);
  if (context.aborted || !found || found.items.length === 0) return null;
  const options = found.items.map((s): Option => ({
    label: s.label,
    detail: s.about,
    type: s.kind,
    hits: s.hits,
    apply: (view, _, from, to) => {
      view.dispatch({
        changes: { from, to, insert: s.insert },
        selection: { anchor: from + s.insert.length },
        scrollIntoView: true,
        userEvent: 'input.complete',
      });
      // A folder is rarely the end of a path.
      if (s.kind === 'folder') startCompletion(view);
    },
  }));
  // Already ranked, so every change of the text asks again.
  return {
    from: Math.max(0, pos - found.replace),
    options,
    filter: false,
    getMatch: (c) => ranges((c as Option).hits),
  };
}

/** Tab with no list open: looks for suggestions and takes the only one, opens the list when
 * there are more, or calls `none` so the shell can try. */
async function onTab(view: EditorView, suggest: Suggest, none: () => void): Promise<void> {
  const { state } = view;
  const pos = state.selection.main.head;
  const found = await suggest(state.sliceDoc(0, pos), true).catch(() => null);
  if (view.state !== state) return; // typed on meanwhile
  const [first, second] = found?.items ?? [];
  if (!found || !first) none();
  else if (second) startCompletion(view);
  else {
    const from = Math.max(0, pos - found.replace);
    view.dispatch({
      changes: { from, to: pos, insert: first.insert },
      selection: { anchor: from + first.insert.length },
      scrollIntoView: true,
      userEvent: 'input.complete',
    });
  }
}

/**
 * The list opens while typing. Tab takes the marked suggestion, Up and Down move, Escape
 * closes. Enter is not bound: it always runs exactly what is typed. Up on the first
 * suggestion goes on to history.
 */
export function suggestions(suggest: Suggest, handOver: () => void): Extension {
  return [
    autocompletion({
      override: [(context) => source(context, suggest)],
      defaultKeymap: false,
      icons: false,
      interactionDelay: 0,
      activateOnTypingDelay: 30,
      maxRenderedOptions: 50,
      tooltipClass: () => 'lumen-suggestions',
      optionClass: (c) => `lumen-${c.type ?? 'value'}`,
    }),
    Prec.highest(
      keymap.of([
        {
          key: 'Tab',
          run: (view) => {
            if (completionStatus(view.state) === 'active' && acceptCompletion(view)) return true;
            void onTab(view, suggest, handOver);
            return true;
          },
        },
        {
          key: 'ArrowDown',
          run: (view) => isOpen(view) && moveCompletionSelection(true)(view),
        },
        {
          key: 'ArrowUp',
          run: (view) => {
            if (!isOpen(view)) return false;
            if (selectedCompletionIndex(view.state) === 0) {
              closeCompletion(view);
              return false;
            }
            return moveCompletionSelection(false)(view);
          },
        },
        {
          key: 'PageDown',
          run: (view) => isOpen(view) && moveCompletionSelection(true, 'page')(view),
        },
        {
          key: 'PageUp',
          run: (view) => isOpen(view) && moveCompletionSelection(false, 'page')(view),
        },
        { key: 'Escape', run: closeCompletion },
      ]),
    ),
  ];
}

const isOpen = (view: EditorView) => currentCompletions(view.state).length > 0;
