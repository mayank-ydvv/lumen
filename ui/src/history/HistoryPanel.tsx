import { FolderOpen, History, XCircle } from 'lucide-react';
import { Dialog } from 'radix-ui';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { errorMessage } from '../ipc';
import { blockOutput, searchHistory, type HistoryItem } from '../ipc/history';
import { formatDuration } from '../blocks/blockText';
import { useTabs } from '../store/tabs';
import { useUi } from '../store/ui';
import { openSessions } from '../terminal/registry';
import { historyRows, shortFolder, visibleRange } from './rows';

const ROW = 30;
const PAGE = 100;
const DEBOUNCE_MS = 120;

function focusedSession() {
  const { tabs, activeId } = useTabs.getState();
  const paneId = tabs.find((t) => t.id === activeId)?.focusedPaneId;
  return paneId === undefined ? undefined : openSessions.get(paneId);
}

const time = (ms: number) =>
  new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** Every command run in Lumen, newest first, searchable by command and output (⇧⌘H /
 * Ctrl+Shift+H). Enter copies a command; Alt+Enter types it into the pane without running. */
export function HistoryPanel() {
  const open = useUi((s) => s.historyOpen);
  const setOpen = useUi((s) => s.setHistoryOpen);
  const [query, setQuery] = useState('');
  const [here, setHere] = useState(false);
  const [failed, setFailed] = useState(false);
  const [folder, setFolder] = useState<string | null>(null);
  const [items, setItems] = useState<HistoryItem[]>([]);
  /** When the list was loaded, for "Today" and "Yesterday". */
  const [now, setNow] = useState(() => Date.now());
  const [next, setNext] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [selected, setSelected] = useState(0);
  const [scrollTop, setScrollTop] = useState(0);
  const [height, setHeight] = useState(400);
  const list = useRef<HTMLDivElement>(null);
  const request = useRef(0);

  // The focused pane's folder, for "This folder".
  useEffect(() => {
    if (!open) return;
    let stale = false;
    void focusedSession()
      ?.cwd()
      .then((cwd) => {
        if (!stale) setFolder(cwd);
      });
    return () => {
      stale = true;
    };
  }, [open]);

  const cwd = here ? folder : null;
  const load = (before: number | null) => {
    const id = ++request.current;
    setLoading(true);
    searchHistory({ query, cwd, exit: failed ? 'failed' : 'any', before, limit: PAGE })
      .then((page) => {
        if (id !== request.current) return;
        setItems((old) => (before === null ? page.items : [...old, ...page.items]));
        setNow(Date.now());
        setNext(page.next);
        setError(null);
        if (before === null) {
          setSelected(0);
          list.current?.scrollTo({ top: 0 });
        }
      })
      .catch((err: unknown) => {
        if (id === request.current) setError(errorMessage(err));
      })
      .finally(() => {
        if (id === request.current) setLoading(false);
      });
  };

  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => {
      load(null);
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
    };
    // `load` reads exactly these.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, query, cwd, failed]);

  const rows = useMemo(() => historyRows(items, now), [items, now]);
  const rowOf = useMemo(() => {
    const map = new Map<number, number>();
    rows.forEach((row, i) => {
      if (row.kind === 'item') map.set(row.index, i);
    });
    return map;
  }, [rows]);
  const { start, end } = visibleRange(scrollTop, height, ROW, rows.length);

  useEffect(() => {
    const el = list.current;
    const row = rowOf.get(selected);
    if (!el || row === undefined) return;
    const top = row * ROW;
    if (top < el.scrollTop)
      el.scrollTop = top - (row > 0 && rows[row - 1]?.kind === 'day' ? ROW : 0);
    else if (top + ROW > el.scrollTop + el.clientHeight) el.scrollTop = top + ROW - el.clientHeight;
  }, [selected, rowOf, rows]);

  const current = items[selected];
  const preview = useOutput(open ? current?.id : undefined);

  const close = () => {
    setOpen(false);
    setNote(null);
    focusedSession()?.focus();
  };
  const copy = (item: HistoryItem) => {
    void navigator.clipboard.writeText(item.command).then(close);
  };
  const typeIn = (item: HistoryItem) => {
    if (item.truncated) {
      setNote('This command was too long to keep whole, so it can only be copied.');
      return;
    }
    if (focusedSession()?.typeCommand(item.command) === true) close();
    else
      setNote(
        'Can’t type this into the pane: it has control characters, or several lines and the shell would run each one.',
      );
  };

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/25 data-[state=open]:animate-[fade-in_120ms_ease-out]" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed top-2 right-2 bottom-2 z-40 flex w-[min(560px,calc(100vw-32px))] flex-col overflow-hidden rounded-panel border border-line-strong bg-canvas text-ui text-fg shadow-2xl outline-none data-[state=open]:animate-[slide-in-right_180ms_var(--ease-snappy)]"
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              const step = e.key === 'ArrowDown' ? 1 : -1;
              setSelected((i) => Math.max(0, Math.min(items.length - 1, i + step)));
            } else if (e.key === 'Enter' && current) {
              e.preventDefault();
              if (e.altKey) typeIn(current);
              else copy(current);
            }
          }}
        >
          <Dialog.Title className="sr-only">Command history</Dialog.Title>
          <div className="flex items-center gap-2 border-b border-line px-3.5 py-2.5">
            <History size={15} className="text-fg-muted" aria-hidden />
            <input
              autoFocus
              value={query}
              spellCheck={false}
              placeholder="Search commands and their output"
              aria-label="Search command history"
              onChange={(e) => {
                setQuery(e.target.value);
                setNote(null);
              }}
              className="min-w-0 flex-1 bg-transparent text-[13.5px] text-fg outline-none placeholder:text-fg-faint"
            />
          </div>
          <div className="flex items-center gap-1.5 border-b border-line px-3 py-1.5">
            <Chip
              on={here}
              disabled={folder === null}
              title={folder ?? 'The focused pane’s folder isn’t known'}
              onClick={() => {
                setHere(!here);
              }}
            >
              <FolderOpen size={12} aria-hidden /> This folder
            </Chip>
            <Chip
              on={failed}
              onClick={() => {
                setFailed(!failed);
              }}
            >
              <XCircle size={12} aria-hidden /> Failed only
            </Chip>
            {here && folder !== null && (
              <span className="ml-1 truncate text-[11px] text-fg-faint">{folder}</span>
            )}
          </div>

          <div
            ref={(el) => {
              list.current = el;
              if (el && el.clientHeight !== height) setHeight(el.clientHeight);
            }}
            role="listbox"
            aria-label="Commands"
            aria-activedescendant={current ? `history-${String(current.id)}` : undefined}
            onScroll={(e) => {
              const el = e.currentTarget;
              setScrollTop(el.scrollTop);
              // The next page, once the end of the list is near.
              const nearEnd = el.scrollTop + el.clientHeight > el.scrollHeight - 10 * ROW;
              if (nearEnd && !loading && next !== null) load(next);
            }}
            className="relative min-h-0 flex-1 overflow-y-auto"
          >
            {error !== null && <p className="px-4 py-6 text-center text-danger">{error}</p>}
            {error === null && !loading && items.length === 0 && (
              <p className="px-6 py-8 text-center text-fg-muted">
                {query === '' && !here && !failed
                  ? 'Commands you run in Lumen show up here, with their folder, time and exit code. History stays on this computer.'
                  : 'No commands match.'}
              </p>
            )}
            <div style={{ height: rows.length * ROW }} className="relative">
              {rows.slice(start, end).map((row, k) => {
                const top = (start + k) * ROW;
                if (row.kind === 'day') {
                  return (
                    <div
                      key={`day-${row.label}-${String(start + k)}`}
                      style={{ top, height: ROW }}
                      className="absolute inset-x-0 flex items-end px-4 pb-1 text-[11px] font-medium tracking-wide text-fg-faint uppercase"
                    >
                      {row.label}
                    </div>
                  );
                }
                const { item, index } = row;
                const active = index === selected;
                const bad = item.exitCode !== null && item.exitCode !== 0;
                return (
                  <div
                    key={item.id}
                    id={`history-${String(item.id)}`}
                    role="option"
                    aria-selected={active}
                    style={{ top, height: ROW }}
                    onMouseMove={() => {
                      if (!active) setSelected(index);
                    }}
                    onDoubleClick={() => {
                      copy(item);
                    }}
                    className={`absolute inset-x-1.5 flex cursor-default items-center gap-2.5 rounded-control px-2.5 ${active ? 'bg-accent-soft' : ''}`}
                  >
                    <span
                      aria-hidden
                      className={`size-1.5 shrink-0 rounded-full ${bad ? 'bg-danger' : item.exitCode === null ? 'bg-line-strong' : 'bg-fg-faint'}`}
                    />
                    <span className="min-w-0 flex-1 truncate font-mono text-[12px]">
                      {item.command}
                      {item.truncated && <span className="text-fg-faint"> …</span>}
                    </span>
                    <span className="max-w-[30%] shrink-0 truncate text-[11px] text-fg-faint">
                      {shortFolder(item.cwd)}
                    </span>
                    {bad && (
                      <span className="shrink-0 rounded-full bg-danger/15 px-1.5 text-[10.5px] font-medium text-danger">
                        {String(item.exitCode)}
                      </span>
                    )}
                    <span className="min-w-11 shrink-0 text-right text-[11px] whitespace-nowrap text-fg-faint tabular-nums">
                      {time(item.startedAt)}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {current && (
            <div className="border-t border-line bg-chrome/60">
              <div className="flex items-center gap-2 px-4 pt-2 text-[11px] text-fg-faint">
                <span className="truncate">{current.cwd ?? 'Unknown folder'}</span>
                <span className="ml-auto shrink-0 tabular-nums">
                  {formatDuration(current.endedAt - current.startedAt)}
                  {current.exitCode !== null && ` · exit ${String(current.exitCode)}`}
                </span>
              </div>
              <pre className="max-h-40 min-h-12 overflow-auto px-4 pt-1 pb-2 font-mono text-[11.5px] leading-[1.45] whitespace-pre-wrap text-fg-muted">
                {preview ?? ' '}
              </pre>
            </div>
          )}

          <div className="flex items-center gap-3 border-t border-line px-4 py-2 text-[11px] text-fg-faint">
            <span className={note === null ? '' : 'text-warn'}>
              {note ??
                `${String(items.length)}${next === null ? '' : '+'} command${items.length === 1 ? '' : 's'}`}
            </span>
            <span className="ml-auto shrink-0">↵ copy · ⌥↵ type into pane · esc close</span>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** The selected command's saved output, fetched after the selection rests a moment. */
function useOutput(id: number | undefined): string | null {
  const cache = useRef(new Map<number, string>());
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    if (id === undefined) return;
    const hit = cache.current.get(id);
    if (hit !== undefined) {
      setText(hit);
      return;
    }
    let stale = false;
    const timer = setTimeout(() => {
      void blockOutput(id)
        .then((out) => {
          const value = out === null ? '(no longer kept)' : out === '' ? '(no output)' : out;
          if (cache.current.size > 200) cache.current.clear();
          cache.current.set(id, value);
          if (!stale) setText(value);
        })
        .catch(() => undefined);
    }, 120);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [id]);
  return id === undefined ? null : text;
}

function Chip(props: {
  on: boolean;
  disabled?: boolean;
  title?: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={props.on}
      disabled={props.disabled}
      title={props.title}
      onClick={props.onClick}
      className={`flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11.5px] transition-colors focus-visible:ring-2 focus-visible:ring-accent-glow focus-visible:outline-none disabled:opacity-40 ${props.on ? 'border-accent/50 bg-accent-soft text-fg' : 'border-line text-fg-muted hover:bg-hover hover:text-fg'}`}
    >
      {props.children}
    </button>
  );
}
