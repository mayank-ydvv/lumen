import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { BlockView } from '../blocks/blockView';
import { cdCommand } from '../terminal/links';
import { useLessons } from '../learn/lessons';
import { useSettings } from '../store/settings';
import { openSessions } from '../terminal/registry';
import type { Theme } from '../themes';
import { mix } from '../design/color';
import { memoryText, upText, useComputer, whereText } from './computer';
import { letters } from './letters';
import { folderName, gitText } from './start';
import { useNextLesson } from './useNextLesson';
import { useRecentFolders } from './useRecentFolders';
import { useStart } from './useStart';

/** On a fresh page in the minimal look: the logo, this computer, and where to go on. */
export function Welcome(props: {
  view: BlockView;
  paneId: string;
  theme: Theme;
  /** Pixels kept free at the sides, and at the bottom for the input line. */
  side: number;
  dock: number;
}) {
  const { view, paneId, theme, side, dock } = props;
  const start = useStart(view);
  const fresh = start !== null;
  const folders = useRecentFolders(fresh);
  const pro = useSettings((s) => s.settings.skill === 'pro');
  const lesson = useNextLesson();

  useEffect(() => {
    if (!fresh) return;
    const session = openSessions.get(paneId);
    session?.setHint('Type a command');
    return () => {
      session?.setHint('');
    };
  }, [fresh, paneId]);

  if (!fresh) return null;
  const session = openSessions.get(paneId);
  return (
    <div
      data-testid="start-page"
      style={{ bottom: dock, paddingInline: side }}
      className="lumen-welcome absolute inset-x-0 top-0 z-[6] flex flex-col overflow-hidden bg-canvas font-mono text-[13px] text-fg"
    >
      <div className="lumen-hello min-h-0 flex-1 items-center justify-center gap-[60px]">
        <Letters theme={theme} />
        <Facts shell={session?.shellName ?? null} />
      </div>
      <div className="lumen-go mb-8 grid shrink-0 gap-x-[72px] gap-y-5">
        {folders.length > 0 && (
          <Section title="Recent folders">
            {folders.map((f) => {
              const command = cdCommand(session?.shellName ?? '', f.path);
              return command === null ? null : (
                <Row
                  key={f.path}
                  title={`${f.path}\nRuns ${command}`}
                  name={folderName(f.path)}
                  about={f.git ? gitText(f.git) : ''}
                  right={f.used}
                  onClick={() => {
                    session?.run(command);
                  }}
                />
              );
            })}
          </Section>
        )}
        {!pro && lesson && (
          <Section title="Next lesson">
            <Row
              title={lesson.about}
              name={lesson.title}
              about=""
              right={`${String(lesson.minutes)} min`}
              onClick={() => void useLessons.getState().take(lesson.id)}
            />
          </Section>
        )}
      </div>
    </div>
  );
}

/** Shares of the text colour, from the middle outwards; the face is in the accent. */
const GREYS = [0.45, 0.6, 0.72, 0.78];

function Letters({ theme }: { theme: Theme }) {
  const { background, foreground } = theme.terminal;
  const inks = theme.letters?.inks ?? [
    theme.accent,
    ...GREYS.map((share) => mix(foreground, background, share)),
  ];
  const lines = useMemo(() => letters(theme.letters?.face ?? 'sun'), [theme]);
  return (
    <pre aria-hidden data-testid="letters" className="lumen-letters shrink-0">
      {lines.map((runs, i) => (
        <div key={i}>
          {runs.map(({ text, ink }, k) =>
            ink === null ? (
              text
            ) : (
              <span key={k} style={{ color: inks[ink] }}>
                {text}
              </span>
            ),
          )}
          {'\n'}
        </div>
      ))}
    </pre>
  );
}

function Facts({ shell }: { shell: string | null }) {
  const { facts, at } = useComputer();
  const [now] = useState(() => Date.now()); // when the page opened
  if (!facts) return null;
  const up = facts.upFor === null ? null : upText(facts.upFor + Math.max(0, now - at) / 1000);
  const rows = [
    ['System', facts.system],
    ['Computer', facts.model],
    ['Processor', facts.processor],
    ['Memory', facts.memory > 0 ? `${memoryText(facts.memory)} GB` : null],
    ['Shell', shell],
    ['Up for', up],
  ] as const;
  return (
    <section aria-label="This computer" className="min-w-0 leading-[1.85]">
      <h2 className="mb-2 truncate font-medium text-bright">
        {whereText(facts) ?? 'This computer'}
      </h2>
      <dl className="grid grid-cols-[108px_minmax(0,1fr)]">
        {rows.map(([name, value]) =>
          value === null ? null : (
            <div key={name} className="contents">
              <dt className="text-fg-muted">{name}</dt>
              <dd className="truncate">{value}</dd>
            </div>
          ),
        )}
      </dl>
    </section>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="min-w-0">
      <h2 className="mb-1.5 text-[12.5px] text-fg-muted">{title}</h2>
      <ul>{children}</ul>
    </section>
  );
}

function Row(props: {
  title: string;
  name: string;
  about: string;
  right: string;
  onClick: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        title={props.title}
        onMouseDown={(e) => {
          e.preventDefault(); // the input line keeps the keyboard
        }}
        onClick={props.onClick}
        className="-mx-2 flex w-[calc(100%+16px)] items-baseline gap-3.5 rounded-[4px] px-2 py-[3px] text-left leading-[22px] whitespace-nowrap text-fg-muted outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset"
      >
        <span className="max-w-[70%] shrink-0 truncate font-medium text-bright">{props.name}</span>
        <span className="min-w-0 flex-1 truncate">{props.about}</span>
        <span className="shrink-0">{props.right}</span>
      </button>
    </li>
  );
}
