import { useState, useSyncExternalStore } from 'react';
import type { BlockView } from '../blocks/blockView';
import { useFailures } from '../blocks/failures';
import type { ErrorHelp } from '../ipc/errorHelp';
import { useExplain } from '../learn/explain';
import { useSettings } from '../store/settings';
import { noteText, sentence } from './notes';
import { useNotes } from './useNotes';

const LINK =
  'pointer-events-auto rounded-[2px] outline-none underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-accent';

/** In the minimal look, one quiet line after a command's output: what the command does
 * (Beginner), or why it failed and what may help. It stands on the empty line the shell's hooks
 * print before the next prompt. */
export function LineNotes(props: {
  view: BlockView;
  pane: number;
  /** Pixels from the pane's left edge, and kept free on the right. */
  left: number;
  right: number;
  /** Shows everything about the newest failure. */
  onWhy: () => void;
}) {
  const { view, pane, left, right, onWhy } = props;
  const marks = useSyncExternalStore(view.subscribeMarks, view.marks);
  const { block: newest, past } = useSyncExternalStore(view.subscribe, view.status);
  const beginner = useSettings((s) => s.settings.skill === 'beginner');
  const [failures] = useFailures(view, pane);
  const about = useNotes(
    pane,
    beginner ? marks.flatMap((m) => (m.command === null ? [] : [m.command])) : [],
  );

  return marks.map(({ id, command, after }) => {
    if (after === null) return null;
    const help = failures.get(id);
    const text = command === null || !beginner ? '' : noteText(about[command] ?? []);
    if (!help && text === '') return null;
    return (
      <div
        key={id}
        data-testid="line-note"
        style={{ top: after + 4, left, right }}
        className="pointer-events-none absolute z-[6] flex h-5 items-center gap-3 font-mono text-[12.5px] leading-5 whitespace-nowrap text-fg-muted"
      >
        {help ? (
          <Failure help={help} view={view} onWhy={id === newest && !past ? onWhy : undefined} />
        ) : (
          <button
            type="button"
            title={`${text}\nClick for more`}
            onMouseDown={(e) => {
              e.preventDefault(); // the input line keeps the keyboard
            }}
            onClick={() => {
              if (command !== null) useExplain.setState({ open: { pane, command } });
            }}
            className={`min-w-0 truncate ${LINK}`}
          >
            {text}
          </button>
        )}
      </div>
    );
  });
}

function Failure(props: { help: ErrorHelp; view: BlockView; onWhy: (() => void) | undefined }) {
  const { help, view, onWhy } = props;
  const [refused, setRefused] = useState(false);
  const [fix] = help.fixes;
  const button = `${LINK} font-medium text-accent underline`;
  return (
    <div role="status" aria-label="Why the command failed" className="flex min-w-0 gap-3">
      <span title={help.help} className="min-w-0 truncate">
        {refused ? 'Clear what you typed first, then choose again.' : sentence(help.title)}
      </span>
      {fix && (
        <button
          type="button"
          title="Puts this at the prompt. Press Enter to run it."
          onClick={() => {
            setRefused(!view.insert(fix.command));
          }}
          className={`max-w-[60%] shrink-0 truncate ${button}`}
        >
          Use {fix.command}
        </button>
      )}
      {onWhy && (
        <button type="button" onClick={onWhy} className={`shrink-0 ${LINK}`}>
          More
        </button>
      )}
    </div>
  );
}
