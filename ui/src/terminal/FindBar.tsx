import { ArrowDown, ArrowUp, CaseSensitive, Regex, WholeWord, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useUi } from '../store/ui';
import { DEFAULT_FIND, queryError, resultLabel, type FindOptions, type FindResults } from './find';
import { openSessions } from './registry';

const focusRing = 'outline-none focus-visible:ring-2 focus-visible:ring-accent-glow';

export function Toggle(props: {
  label: string;
  on: boolean;
  onChange: (on: boolean) => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      title={props.label}
      aria-label={props.label}
      aria-pressed={props.on}
      onClick={() => {
        props.onChange(!props.on);
      }}
      className={`grid size-6 place-items-center rounded-control transition-colors duration-100 ${
        props.on ? 'bg-accent-soft text-fg' : 'text-fg-muted hover:bg-hover hover:text-fg'
      } ${focusRing}`}
    >
      {props.children}
    </button>
  );
}

function IconButton(props: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      title={props.label}
      aria-label={props.label}
      disabled={props.disabled}
      onClick={props.onClick}
      className={`grid size-6 place-items-center rounded-control text-fg-muted transition-colors duration-100 hover:bg-hover hover:text-fg disabled:opacity-40 disabled:hover:bg-transparent ${focusRing}`}
    >
      {props.children}
    </button>
  );
}

/** Find bar over a pane: Enter = next, Shift+Enter = previous, Esc = close. */
export function FindBar({ paneId }: { paneId: string }) {
  const request = useUi((s) => s.findRequest);
  const close = useUi((s) => s.closeFind);
  // A jump from search-all opens the bar on its query.
  const [query, setQuery] = useState(() => useUi.getState().findSeed?.query ?? '');
  const [options, setOptions] = useState<FindOptions>(
    () => useUi.getState().findSeed?.options ?? DEFAULT_FIND,
  );
  const [seenRequest, setSeenRequest] = useState(request);
  if (request !== seenRequest) {
    setSeenRequest(request);
    const seed = useUi.getState().findSeed;
    if (seed) {
      setQuery(seed.query);
      setOptions(seed.options);
    }
  }
  const [results, setResults] = useState<FindResults>();
  const input = useRef<HTMLInputElement>(null);
  const error = queryError(query, options);

  useEffect(() => {
    const session = openSessions.get(paneId);
    if (!session) return;
    session.onFindResults = setResults;
    return () => {
      session.onFindResults = undefined;
      session.clearFind();
    };
  }, [paneId]);

  // Search as you type (from the current position, so the match doesn't jump ahead).
  useEffect(() => {
    if (error !== undefined) return;
    const session = openSessions.get(paneId);
    if (!session) return;
    void session.find(query, options).then((found) => {
      if (query === '' || !found) setResults(query === '' ? undefined : { index: -1, count: 0 });
    });
  }, [paneId, query, options, error]);

  // Every "find" (even with the bar open) focuses the field and selects the query; after a
  // jump from search-all, the newest match is shown.
  useEffect(() => {
    const seed = useUi.getState().findSeed;
    if (seed) void openSessions.get(paneId)?.find(seed.query, seed.options, true);
    input.current?.focus();
    input.current?.select();
  }, [request, paneId]);

  const step = (backwards: boolean) => {
    if (query !== '' && error === undefined)
      void openSessions.get(paneId)?.find(query, options, backwards);
  };
  const dismiss = () => {
    close();
    openSessions.get(paneId)?.focus();
  };
  const label = error ?? resultLabel(query, results);

  return (
    <div
      role="search"
      aria-label="Find in pane"
      className="absolute top-2 right-3 z-20 flex items-center gap-1 rounded-panel border border-line-strong bg-raised py-1 pr-1 pl-2.5 text-ui shadow-xl animate-[pop-in_140ms_var(--ease-snappy)]"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          dismiss();
        }
      }}
    >
      <input
        ref={input}
        value={query}
        spellCheck={false}
        placeholder="Find"
        aria-label="Find"
        aria-invalid={error !== undefined}
        onChange={(e) => {
          setQuery(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            step(e.shiftKey);
          }
        }}
        className="w-44 shrink-0 bg-transparent font-mono text-[12px] text-fg outline-none placeholder:text-fg-faint"
      />
      <span
        aria-live="polite"
        className={`min-w-16 text-right text-[11px] tabular-nums whitespace-nowrap ${error === undefined ? 'text-fg-muted' : 'text-danger'}`}
      >
        {label}
      </span>
      <div className="mx-1 h-4 w-px bg-line" />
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
        <Regex size={14} />
      </Toggle>
      <div className="mx-1 h-4 w-px bg-line" />
      <IconButton
        label="Previous match (Shift+Enter)"
        disabled={!results?.count}
        onClick={() => {
          step(true);
        }}
      >
        <ArrowUp size={14} />
      </IconButton>
      <IconButton
        label="Next match (Enter)"
        disabled={!results?.count}
        onClick={() => {
          step(false);
        }}
      >
        <ArrowDown size={14} />
      </IconButton>
      <IconButton label="Close (Esc)" onClick={dismiss}>
        <X size={14} />
      </IconButton>
    </div>
  );
}
