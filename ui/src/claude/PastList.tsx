import { Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { errorMessage } from '../ipc';
import { agentPast, agentPastSearch, type Hit, type Past } from '../ipc/agent';
import { Problem } from '../workflows/ui';
import { TextButton } from './parts';
import { useAgent } from './store';

/** How many are shown until asked for more. */
const FEW = 6;
const PAUSE_MS = 250;

const day = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** The project's earlier conversations, from Claude Code's own files. */
export function PastList({ pane }: { pane: number }) {
  const readPast = useAgent((s) => s.readPast);
  const [past, setPast] = useState<Past[]>([]);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [all, setAll] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const asked = query.trim();
  useEffect(() => {
    let gone = false;
    agentPast(pane).then(
      (list) => {
        if (!gone) setPast(list);
      },
      (err: unknown) => {
        if (!gone) setProblem(errorMessage(err));
      },
    );
    return () => {
      gone = true;
      // Ends a search that is still going on.
      void agentPastSearch(pane, '').catch(() => undefined);
    };
  }, [pane]);
  useEffect(() => {
    if (asked === '') return;
    let gone = false;
    const timer = setTimeout(() => {
      agentPastSearch(pane, asked).then(
        (found) => {
          if (!gone) setHits(found);
        },
        (err: unknown) => {
          if (!gone) setProblem(errorMessage(err));
        },
      );
    }, PAUSE_MS);
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [pane, asked]);
  if (problem !== null) return <Problem>{problem}</Problem>;
  if (past.length === 0) return null;
  const around = new Map(hits?.map((h) => [h.conversation, h.around]));
  // By its text, or by its name.
  const found =
    asked === ''
      ? past
      : past.filter(
          (p) => around.has(p.conversation) || p.title?.toLowerCase().includes(asked.toLowerCase()),
        );
  const shown = all ? found : found.slice(0, FEW);
  return (
    <section aria-label="Earlier conversations" className="mt-6 border-t border-line pt-4">
      <h3 className="font-semibold">Earlier conversations here</h3>
      <label className="mt-2 flex items-center gap-2 rounded-control border border-line bg-chrome px-2.5 focus-within:ring-2 focus-within:ring-accent-glow">
        <Search size={13} className="shrink-0 text-fg-faint" aria-hidden />
        <input
          type="search"
          aria-label="Search in earlier conversations"
          placeholder="Search what was said"
          value={query}
          maxLength={200}
          onChange={(e) => {
            setQuery(e.target.value);
            setHits(null);
          }}
          className="min-w-0 flex-1 bg-transparent py-1.5 select-text outline-none placeholder:text-fg-faint"
        />
      </label>
      <ul className="-mx-2 mt-2">
        {shown.map((p) => (
          <li key={p.conversation}>
            <button
              type="button"
              onClick={() => void readPast(p.conversation, p.title ?? 'Conversation')}
              className="block w-full rounded-control px-2 py-1.5 text-left outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent-glow"
            >
              <span className={`block truncate ${p.title === null ? 'text-fg-muted italic' : ''}`}>
                {p.title ?? 'Can’t be read'}
              </span>
              {asked !== '' && around.has(p.conversation) && (
                <span className="block truncate text-[12px] text-fg-muted">
                  {around.get(p.conversation)}
                </span>
              )}
              <span className="block text-[12px] text-fg-muted tabular-nums">
                {p.at === null ? '' : day.format(p.at)}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {asked !== '' && found.length === 0 && (
        <p role="status" className="text-fg-muted">
          {hits === null ? 'Searching…' : 'Nothing found.'}
        </p>
      )}
      {!all && found.length > FEW && (
        <TextButton
          onClick={() => {
            setAll(true);
          }}
        >
          Show all {found.length}
        </TextButton>
      )}
    </section>
  );
}
