import { CaseSensitive, Regex, Search, WholeWord } from 'lucide-react';
import { Dialog } from 'radix-ui';
import { useEffect, useMemo, useRef, useState } from 'react';
import { errorMessage } from '../ipc';
import type { SearchResults } from '../ipc/bindings';
import { searchPanes } from '../ipc/pty';
import { leaves } from '../layout/tree';
import { tabLabel, useTabs } from '../store/tabs';
import { useUi } from '../store/ui';
import { DEFAULT_FIND, type FindOptions } from '../terminal/find';
import { Toggle } from '../terminal/FindBar';
import { openSessions } from '../terminal/registry';
import { groupHits, highlight, type PanePlace, type ResultGroup } from './results';

const DEBOUNCE_MS = 120;

function label(title: string | undefined, fallback: string): string {
  const trimmed = title?.trim() ?? '';
  return trimmed === '' ? fallback : trimmed;
}

/** Where each open terminal (by PTY id) sits in the tabs, for headings and jumping. */
function placeFinder(): (ptyPane: number) => PanePlace | undefined {
  const { tabs, panes } = useTabs.getState();
  const byPty = new Map<number, PanePlace>();
  tabs.forEach((tab, tabIndex) => {
    const ids = leaves(tab.root);
    ids.forEach((paneId, i) => {
      const pty = openSessions.get(paneId)?.ptyPane;
      if (pty === undefined) return;
      byPty.set(pty, {
        tabId: tab.id,
        tabIndex,
        tabLabel: label(panes[paneId]?.title, panes[paneId]?.shell ?? tabLabel(tab, panes)),
        paneId,
        paneNumber: i + 1,
        paneCount: ids.length,
      });
    });
  });
  return (pty) => byPty.get(pty);
}

function heading(place: PanePlace): string {
  const tab = `Tab ${String(place.tabIndex + 1)} · ${place.tabLabel}`;
  return place.paneCount > 1 ? `${tab} · pane ${String(place.paneNumber)}` : tab;
}

/** Shows the chosen pane and opens its find bar on the same query. */
function jump(place: PanePlace, query: string, options: FindOptions): void {
  const ws = useTabs.getState();
  ws.activate(place.tabId);
  ws.focusPane(place.paneId);
  const ui = useUi.getState();
  ui.setSearchOpen(false);
  ui.openFind(place.paneId, { query, options });
}

/** Search the recent output of every tab and pane at once (⇧⌘F / Ctrl+Alt+Shift+F). */
export function SearchAll() {
  const open = useUi((s) => s.searchOpen);
  const setOpen = useUi((s) => s.setSearchOpen);
  const [query, setQuery] = useState('');
  const [options, setOptions] = useState<FindOptions>(DEFAULT_FIND);
  const [results, setResults] = useState<SearchResults | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState(0);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open || query === '') return;
    let stale = false;
    const timer = setTimeout(() => {
      searchPanes(query, options)
        .then((r) => {
          if (stale) return;
          setResults(r);
          setError(null);
          setSelected(0);
        })
        .catch((err: unknown) => {
          if (!stale) setError(errorMessage(err));
        });
    }, DEBOUNCE_MS);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [open, query, options]);

  // An empty query shows the hint, whatever the last search returned.
  const shown = query === '' ? null : results;
  const shownError = query === '' ? null : error;
  const groups: ResultGroup[] = useMemo(
    () => (shown ? groupHits(shown.hits, placeFinder()) : []),
    [shown],
  );
  /** Index of each group's first row in the flat list. */
  const offsets = useMemo(
    () =>
      groups.reduce<number[]>(
        (acc, _g, i) => [
          ...acc,
          i === 0 ? 0 : (acc[i - 1] ?? 0) + (groups[i - 1]?.hits.length ?? 0),
        ],
        [],
      ),
    [groups],
  );
  const flat = useMemo(
    () => groups.flatMap((g) => g.hits.map((hit) => ({ place: g.place, hit }))),
    [groups],
  );

  useEffect(() => {
    list.current
      ?.querySelector(`[data-index="${String(selected)}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [selected]);

  const close = () => {
    setOpen(false);
    const { tabs, activeId } = useTabs.getState();
    const focused = tabs.find((t) => t.id === activeId)?.focusedPaneId;
    if (focused) openSessions.get(focused)?.focus();
  };

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/30 data-[state=open]:animate-[fade-in_120ms_ease-out]" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed top-[12vh] left-1/2 z-40 flex max-h-[70vh] w-[min(680px,calc(100vw-48px))] -translate-x-1/2 flex-col overflow-hidden rounded-panel border border-line-strong bg-canvas text-ui text-fg shadow-2xl outline-none data-[state=open]:animate-[pop-in_160ms_var(--ease-snappy)]"
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              const step = e.key === 'ArrowDown' ? 1 : -1;
              setSelected((i) => Math.max(0, Math.min(flat.length - 1, i + step)));
            } else if (e.key === 'Enter') {
              const target = flat[selected];
              if (target) {
                e.preventDefault();
                jump(target.place, query, options);
              }
            }
          }}
        >
          <Dialog.Title className="sr-only">Search all tabs</Dialog.Title>
          <div className="flex items-center gap-2 border-b border-line px-3.5 py-2.5">
            <Search size={15} className="text-fg-muted" aria-hidden />
            <input
              autoFocus
              value={query}
              spellCheck={false}
              placeholder="Search all tabs"
              aria-label="Search all tabs"
              aria-invalid={shownError !== null}
              onChange={(e) => {
                setQuery(e.target.value);
              }}
              className="min-w-0 flex-1 bg-transparent text-[13.5px] text-fg outline-none placeholder:text-fg-faint"
            />
            <Toggle
              label="Match case"
              on={options.caseSensitive}
              onChange={(caseSensitive) => {
                setOptions({ ...options, caseSensitive });
              }}
            >
              <CaseSensitive size={15} />
            </Toggle>
            <Toggle
              label="Whole word"
              on={options.wholeWord}
              onChange={(wholeWord) => {
                setOptions({ ...options, wholeWord });
              }}
            >
              <WholeWord size={15} />
            </Toggle>
            <Toggle
              label="Regular expression"
              on={options.regex}
              onChange={(regex) => {
                setOptions({ ...options, regex });
              }}
            >
              <Regex size={15} />
            </Toggle>
          </div>

          <div
            ref={list}
            role={flat.length > 0 ? 'listbox' : undefined}
            aria-label={flat.length > 0 ? 'Results' : undefined}
            className="min-h-0 flex-1 overflow-y-auto py-1"
          >
            {query === '' && (
              <p className="px-4 py-6 text-center text-fg-muted">
                Finds text in every tab and pane: the last 2 MB each. Screens of full-screen
                programs (vim, less, htop) aren’t included.
              </p>
            )}
            {shownError !== null && (
              <p className="px-4 py-6 text-center text-danger">{shownError}</p>
            )}
            {query !== '' && shownError === null && shown && flat.length === 0 && (
              <p className="px-4 py-6 text-center text-fg-muted">No matches in any tab.</p>
            )}
            {groups.map((group, g) => (
              <div key={group.place.paneId} role="group" aria-label={heading(group.place)}>
                <div className="sticky top-0 bg-canvas/95 px-4 pt-2 pb-1 text-[11px] font-medium tracking-wide text-fg-faint uppercase backdrop-blur-sm">
                  {heading(group.place)}
                </div>
                {group.hits.map((hit, h) => {
                  const i = (offsets[g] ?? 0) + h;
                  const active = i === selected;
                  return (
                    <div
                      key={`${String(hit.pane)}-${String(hit.linesAgo)}`}
                      role="option"
                      aria-selected={active}
                      data-index={i}
                      onMouseMove={() => {
                        if (!active) setSelected(i);
                      }}
                      onClick={() => {
                        jump(group.place, query, options);
                      }}
                      className={`mx-1.5 flex cursor-default items-baseline gap-3 rounded-control px-2.5 py-1 ${active ? 'bg-accent-soft' : ''}`}
                    >
                      <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-fg-muted">
                        {highlight(hit.line.trim(), query, options).map((s, k) =>
                          s.match ? (
                            <mark key={k} className="rounded-[2px] bg-accent/30 px-px text-fg">
                              {s.text}
                            </mark>
                          ) : (
                            <span key={k}>{s.text}</span>
                          ),
                        )}
                      </span>
                      <span className="shrink-0 text-[11px] text-fg-faint">
                        {hit.linesAgo === 0
                          ? 'latest'
                          : `${String(hit.linesAgo)} line${hit.linesAgo === 1 ? '' : 's'} up`}
                      </span>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>

          <div className="flex items-center gap-3 border-t border-line px-4 py-2 text-[11px] text-fg-faint">
            <span>
              {shown
                ? `${String(flat.length)}${shown.truncated ? '+' : ''} matching line${flat.length === 1 ? '' : 's'}`
                : ' '}
            </span>
            <span className="ml-auto">↑↓ move · ↵ jump to it · esc close</span>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
