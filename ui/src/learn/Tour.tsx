import { X } from 'lucide-react';
import { RadioGroup } from 'radix-ui';
import { useEffect, useRef, type ReactNode } from 'react';
import logo from '../design/logo.svg';
import type { Skill } from '../ipc/learn';
import { formatChord, type ActionId } from '../keys/keymap';
import { OS } from '../platform';
import { useProfiles } from '../store/profiles';
import { flushSettings, useLook, useSettings } from '../store/settings';
import { useUi } from '../store/ui';
import { focusedSession } from '../terminal/focused';
import { allThemes } from '../themes';
import { WINDOW_KIND } from '../windowKind';
import { Button } from '../workflows/ui';
import { CourseInvite } from './CourseInvite';

const SKILLS: readonly { value: Skill; label: string; hint: string }[] = [
  { value: 'beginner', label: 'I’m new to this', hint: 'Hints while you type' },
  {
    value: 'intermediate',
    label: 'I know the basics',
    hint: 'Explanations when you point at something',
  },
  { value: 'pro', label: 'I live in here', hint: 'No hints' },
];

/** The system's own default shell, which has no id. */
const DEFAULT = 'default';

const STEPS: readonly { title: string; about: string; Body: () => ReactNode }[] = [
  {
    title: 'How well do you know the terminal?',
    about: 'Lumen explains as much as you like.',
    Body: SkillStep,
  },
  { title: 'Pick a look', about: 'It changes right away.', Body: ThemeStep },
  { title: 'Which shell?', about: 'The program that runs your commands.', Body: ShellStep },
  { title: 'Help from an AI?', about: 'Off unless you turn it on.', Body: AiStep },
  { title: 'That’s all', about: 'Three things worth remembering:', Body: TipsStep },
];

/** Closes the tour. Leaving it before choosing a level means Intermediate. */
function closeTour(): void {
  const { settings, update } = useSettings.getState();
  if (settings.skill === null) update({ skill: 'intermediate' });
  useUi.getState().setTour(null);
  focusedSession()?.focus();
}

/** The first launch in five small steps, beside the terminal. It never takes the keyboard by
 * itself; opened from the palette it does. Every choice applies at once. */
export function Tour() {
  const tour = useUi((s) => s.tour);
  // It would cover the buttons of the panel on the right.
  const covers = useUi((s) => s.agentOpen || s.toolsOpen || s.pluginPanel !== null);
  const card = useRef<HTMLDivElement>(null);
  const byHand = tour?.byHand === true;
  const hidden = tour === null || covers || WINDOW_KIND !== 'main';
  useEffect(() => {
    if (byHand && !hidden) card.current?.focus();
  }, [byHand, hidden]);
  if (hidden) return null;
  const step = STEPS[tour.step];
  if (!step) return null;
  const { Body } = step;
  const go = (to: number) => {
    useUi.getState().setTour({ ...tour, step: to });
  };
  const last = tour.step === STEPS.length - 1;
  return (
    <div
      ref={card}
      role="region"
      aria-label="Welcome to Lumen"
      data-region="panel"
      tabIndex={-1}
      // Clicks here keep the keyboard in the terminal.
      onMouseDown={(e) => {
        e.preventDefault();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') closeTour();
      }}
      className="fixed right-5 bottom-12 z-20 w-[340px] rounded-panel border border-line-strong bg-raised p-4 text-ui shadow-2xl outline-none focus-visible:ring-2 focus-visible:ring-accent animate-[pop-in_200ms_var(--ease-snappy)]"
    >
      <div className="flex items-start gap-3 pb-3">
        {tour.step === 0 && <img src={logo} alt="" className="size-9" />}
        <div aria-live="polite" className="flex-1">
          <h2 className="text-[13.5px] font-semibold text-fg">{step.title}</h2>
          <p className="text-fg-muted">{step.about}</p>
        </div>
        <button
          type="button"
          aria-label="Skip the tour"
          title="Skip the tour"
          onClick={closeTour}
          className="-mt-1 -mr-1 rounded-control p-1.5 text-fg-faint outline-none hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-accent"
        >
          <X size={14} aria-hidden />
        </button>
      </div>
      <Body />
      <div className="mt-4 flex items-center gap-2">
        <span className="flex-1 text-[12px] text-fg-faint tabular-nums">
          {tour.step + 1} of {STEPS.length}
        </span>
        {tour.step > 0 && (
          <Button
            onClick={() => {
              go(tour.step - 1);
            }}
          >
            Back
          </Button>
        )}
        <Button
          primary
          onClick={() => {
            if (last) closeTour();
            else go(tour.step + 1);
          }}
        >
          {last ? 'Start using Lumen' : 'Next'}
        </Button>
      </div>
    </div>
  );
}

function Choices(props: {
  label: string;
  value: string;
  options: readonly { value: string; label: string; hint?: string }[];
  onChange: (value: string) => void;
}) {
  return (
    <RadioGroup.Root
      aria-label={props.label}
      value={props.value}
      onValueChange={props.onChange}
      className="flex max-h-60 flex-col gap-1 overflow-y-auto"
    >
      {props.options.map((o) => (
        <RadioGroup.Item
          key={o.value}
          value={o.value}
          className="rounded-control border border-line px-3 py-2 text-left outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset data-[state=checked]:border-accent data-[state=checked]:bg-accent-soft"
        >
          <span className="block text-fg">{o.label}</span>
          {o.hint !== undefined && (
            <span className="block text-[12px] text-fg-muted">{o.hint}</span>
          )}
        </RadioGroup.Item>
      ))}
    </RadioGroup.Root>
  );
}

function SkillStep() {
  const skill = useSettings((s) => s.settings.skill);
  const update = useSettings((s) => s.update);
  return (
    <Choices
      label="How much to explain"
      value={skill ?? ''}
      options={SKILLS}
      onChange={(v) => {
        update({ skill: v as Skill });
      }}
    />
  );
}

const NEXT_LOOK = {
  minimal: { look: 'notebook', label: 'Use Notebook' },
  notebook: { look: 'classic', label: 'Use Classic' },
  classic: { look: 'minimal', label: 'Use Minimal' },
} as const;

function ThemeStep() {
  const look = useLook();
  const theme = useSettings((s) => s.theme);
  const own = useSettings((s) => s.settings.ownThemes);
  const update = useSettings((s) => s.update);
  return (
    <>
      <RadioGroup.Root
        aria-label="Theme"
        value={theme.id}
        onValueChange={(id) => {
          update({ theme: id });
        }}
        className="grid grid-cols-5 gap-2"
      >
        {allThemes(own).map((t) => (
          <RadioGroup.Item
            key={t.id}
            value={t.id}
            aria-label={t.name}
            title={t.name}
            style={{ background: t.terminal.background }}
            className="flex h-10 items-center justify-center gap-1 rounded-control border border-line-strong outline-none focus-visible:ring-2 focus-visible:ring-accent data-[state=checked]:shadow-[0_0_0_2px_var(--color-accent)]"
          >
            {[t.accent, t.terminal.cyan, t.terminal.foreground].map((c, i) => (
              <span key={i} className="size-2 rounded-full" style={{ background: c }} />
            ))}
          </RadioGroup.Item>
        ))}
      </RadioGroup.Root>
      <p className="mt-2 text-fg-muted">{theme.name}</p>
      <p className="mt-3 flex items-center justify-between gap-3 border-t border-line pt-3 text-[12px] text-fg-muted">
        {
          {
            minimal: 'Your commands and their output, and little else.',
            notebook: 'Commands are numbered on a page, with notes beside them.',
            classic: 'A plain terminal, without numbers and notes.',
          }[look]
        }
        <Button
          onClick={() => {
            update({ look: NEXT_LOOK[look].look });
          }}
        >
          {NEXT_LOOK[look].label}
        </Button>
      </p>
    </>
  );
}

function ShellStep() {
  const { shells, profiles, loadShells } = useProfiles();
  const chosen = useSettings((s) => s.settings.defaultProfile);
  const update = useSettings((s) => s.update);
  useEffect(() => {
    void loadShells();
  }, [loadShells]);
  return (
    <>
      <Choices
        label="Shell for new tabs"
        value={chosen ?? DEFAULT}
        options={[
          { value: DEFAULT, label: 'Your system’s own', hint: 'Right for most people' },
          ...profiles.map((p) => ({ value: p.id, label: p.name })),
          ...shells.map((s) => ({ value: s.id, label: s.name })),
        ]}
        onChange={(v) => {
          update({ defaultProfile: v === DEFAULT ? null : v });
        }}
      />
      <p className="mt-2 text-[12px] text-fg-muted">For new tabs. This one stays as it is.</p>
    </>
  );
}

function AiStep() {
  const ai = useSettings((s) => s.settings.ai);
  const update = useSettings((s) => s.update);
  return (
    <>
      <Choices
        label="Help from an AI"
        value={ai ? 'on' : 'off'}
        options={[
          { value: 'off', label: 'Keep it off', hint: 'Nothing is ever sent' },
          {
            value: 'on',
            label: 'Turn it on',
            hint: 'Turns plain words into commands and explains errors. You see each text before it is sent.',
          },
        ]}
        onChange={(v) => {
          update({ ai: v === 'on' });
          // The core holds the switch: tell it now, not after the usual pause.
          void flushSettings();
        }}
      />
      {ai && (
        <div className="mt-2 flex items-center justify-between gap-3 text-[12px] text-fg-muted">
          It needs your own key, or a model on this computer.
          <Button
            onClick={() => {
              useUi.getState().openSettingsAt('ai');
            }}
          >
            Set up
          </Button>
        </div>
      )}
    </>
  );
}

function TipsStep() {
  const beginner = useSettings((s) => s.settings.skill === 'beginner');
  const keymap = useSettings((s) => s.keymap);
  const keys = (id: ActionId) => {
    const chord = [...keymap].find(([, action]) => action === id)?.[0];
    return chord === undefined ? 'no shortcut' : formatChord(chord, OS);
  };
  const tips: readonly { keys: string; text: string }[] = [
    {
      keys: keys('palette'),
      text: 'finds everything Lumen can do, also this tour and the lessons',
    },
    { keys: keys('history'), text: 'shows every command you ran, and what it printed' },
    { keys: keys('openSettings'), text: 'opens the settings' },
  ];
  return (
    <>
      <ul className="flex flex-col gap-2">
        {tips.map((tip) => (
          <li key={tip.text} className="flex items-baseline gap-3">
            <kbd className="w-24 shrink-0 rounded-control border border-line bg-chrome px-1.5 py-0.5 text-center font-mono text-[12px] text-fg">
              {tip.keys}
            </kbd>
            <span className="text-fg-muted">{tip.text}</span>
          </li>
        ))}
      </ul>
      {beginner && (
        <CourseInvite
          text="Short lessons that start from zero. At the end you have a web page you made with Claude Code."
          onTake={closeTour}
        />
      )}
    </>
  );
}
