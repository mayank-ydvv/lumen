import { X } from 'lucide-react';
import type { Skill } from '../ipc/learn';
import { useSettings } from '../store/settings';
import { useUi } from '../store/ui';
import { WINDOW_KIND } from '../windowKind';

const SKILLS: readonly { value: Skill; label: string; hint: string }[] = [
  { value: 'beginner', label: 'I’m new to this', hint: 'Hints while you type' },
  {
    value: 'intermediate',
    label: 'I know the basics',
    hint: 'Explanations when you point at something',
  },
  { value: 'pro', label: 'I live in here', hint: 'No hints' },
];

/** Asks once how much to explain. It never takes the keyboard from the terminal, and closing
 * it means Intermediate. */
export function SkillCard() {
  const chosen = useSettings((s) => s.settings.skill);
  const update = useSettings((s) => s.update);
  // It would cover the buttons of the panel on the right.
  const covers = useUi((s) => s.agentOpen || s.toolsOpen);
  if (chosen !== null || covers || WINDOW_KIND !== 'main') return null;
  return (
    <div
      role="region"
      aria-label="How well do you know the terminal?"
      // Clicks here keep the keyboard in the terminal.
      onMouseDown={(e) => {
        e.preventDefault();
      }}
      className="fixed right-5 bottom-12 z-20 w-[300px] rounded-panel border border-line-strong bg-raised p-3 text-ui shadow-2xl animate-[pop-in_200ms_var(--ease-snappy)]"
    >
      <div className="flex items-start justify-between pb-2 pl-1.5">
        <div>
          <div className="font-medium text-fg">How well do you know the terminal?</div>
          <div className="text-[12px] text-fg-faint">You can change this in Settings → Learn.</div>
        </div>
        <button
          type="button"
          aria-label="Skip"
          onClick={() => {
            update({ skill: 'intermediate' });
          }}
          className="rounded-control p-1 text-fg-faint outline-none hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-accent-glow"
        >
          <X size={14} aria-hidden />
        </button>
      </div>
      {SKILLS.map((s) => (
        <button
          key={s.value}
          type="button"
          onClick={() => {
            update({ skill: s.value });
          }}
          className="block w-full rounded-control px-1.5 py-1.5 text-left outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent-glow"
        >
          <span className="block text-fg">{s.label}</span>
          <span className="block text-[12px] text-fg-faint">{s.hint}</span>
        </button>
      ))}
    </div>
  );
}
