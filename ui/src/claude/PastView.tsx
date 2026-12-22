import { ArrowLeft } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { Problem } from '../workflows/ui';
import { Entry } from './Entry';
import { TextButton } from './parts';
import { Start } from './StartView';
import { resumeInTerminal, useAgent, type EarlierTalk, type Place } from './store';

/** An earlier conversation to read. It goes on only when asked to. */
export function PastView(props: { past: EarlierTalk; place: Extract<Place, { at: 'ready' }> }) {
  const { past, place } = props;
  const { show, wide } = useAgent();
  const [fork, setFork] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
  }, []);
  const { conversation, items } = past;
  return (
    <>
      <div className="px-4 pt-3">
        <button
          type="button"
          onClick={() => {
            show(null);
          }}
          className="-ml-1 flex items-center gap-1 rounded-control px-1 text-fg-muted outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-accent-glow"
        >
          <ArrowLeft size={14} aria-hidden /> Back
        </button>
      </div>
      <div
        ref={box}
        role="region"
        aria-label="Earlier conversation"
        tabIndex={0}
        className="min-h-20 flex-1 overflow-y-auto px-4 py-2 outline-none"
      >
        {items.length === 0 && (
          <p className="text-fg-muted">
            Lumen can’t read this one. Claude Code may still be able to go on with it.
          </p>
        )}
        {items.map((item) => (
          <Entry key={item.key} session={0} item={item} mark={undefined} wide={wide} />
        ))}
      </div>
      <div className="max-h-[60%] shrink-0 overflow-y-auto border-t border-line px-4 pt-3 pb-4">
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={fork}
            onChange={(e) => {
              setFork(e.target.checked);
            }}
            className="accent-(--color-accent)"
          />
          Go on in a copy, and leave this one as it is
        </label>
        <Start check={place.check} resume={{ conversation, fork }} />
        <p className="mt-2">
          <TextButton
            onClick={() => {
              setProblem(resumeInTerminal(place.pane, conversation));
            }}
          >
            Go on in the terminal instead
          </TextButton>
        </p>
        {problem !== null && <Problem>{problem}</Problem>}
      </div>
    </>
  );
}
