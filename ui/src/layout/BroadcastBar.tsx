import { Radio } from 'lucide-react';
import { formatChord } from '../keys/keymap';
import { OS } from '../platform';
import { useSettings } from '../store/settings';
import { useTabs } from '../store/tabs';
import { openSessions } from '../terminal/registry';

/** Shown above a tab's panes while broadcast is on, so it is never on by surprise. */
export function BroadcastBar({ panes, focusedPaneId }: { panes: number; focusedPaneId: string }) {
  const toggle = useTabs((s) => s.toggleBroadcast);
  const keymap = useSettings((s) => s.keymap);
  const chord = [...keymap].find(([, id]) => id === 'toggleBroadcast')?.[0];
  return (
    <div
      role="status"
      className="flex h-8 shrink-0 items-center gap-2 border-b border-warn/30 bg-warn-soft px-3 text-ui text-fg"
    >
      <Radio size={14} strokeWidth={2} className="text-warn" aria-hidden />
      <span>
        <strong className="font-semibold">Broadcasting</strong>
        <span className="text-fg-muted">
          {' '}
          — what you type goes to all {panes} panes in this tab
        </span>
      </span>
      <button
        type="button"
        onClick={() => {
          toggle();
          openSessions.get(focusedPaneId)?.focus();
        }}
        className="ml-auto flex items-center gap-2 rounded-control px-2 py-0.5 text-fg outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent-glow"
      >
        Stop
        {chord && (
          <span className="font-mono text-[11px] text-fg-faint">{formatChord(chord, OS)}</span>
        )}
      </button>
    </div>
  );
}
