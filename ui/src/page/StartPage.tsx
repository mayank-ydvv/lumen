import { Folder, GraduationCap } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import type { BlockView } from '../blocks/blockView';
import { recentFolders, type RecentFolder } from '../ipc/history';
import { useLessons } from '../learn/lessons';
import { OS } from '../platform';
import { useSettings } from '../store/settings';
import { cdCommand } from '../terminal/links';
import { openSessions } from '../terminal/registry';
import { useStart } from './useStart';
import { folderName, gitText, nextLesson, usedText } from './start';

/** Shorter than this, there is no point. */
const LEAST = 90;

const TRY = [
  { command: 'ls', about: 'List the files in this folder' },
  { command: 'pwd', about: 'Show which folder you are in' },
  {
    command: { macos: 'open .', windows: 'start .', linux: 'xdg-open .' }[OS],
    about:
      { macos: 'Show this folder in Finder', windows: 'Show this folder in Explorer' }[
        OS as string
      ] ?? 'Show this folder in the file manager',
  },
];

/** On a fresh page: where the person worked last, commands to try and the next lesson. */
export function StartPage(props: {
  view: BlockView;
  paneId: string;
  /** Pixels from the pane's left edge. */
  left: number;
  /** There is no margin, which has the lesson otherwise. */
  lesson: boolean;
}) {
  const { view, paneId, left, lesson } = props;
  const start = useStart(view);
  const pro = useSettings((s) => s.settings.skill === 'pro');
  const [folders, setFolders] = useState<(RecentFolder & { used: string })[]>([]);
  const fresh = start !== null;

  useEffect(() => {
    if (!fresh) return;
    const session = openSessions.get(paneId);
    session?.setHint('Type a command');
    let gone = false;
    recentFolders()
      .then((found) => {
        if (gone) return;
        const now = Date.now();
        setFolders(found.map((f) => ({ ...f, used: usedText(f.usedAt, now) })));
      })
      .catch((err: unknown) => {
        console.warn('[lumen] no recent folders:', err);
      });
    return () => {
      gone = true;
      session?.setHint('');
    };
  }, [fresh, paneId]);

  if (!start || view.height() - start.top < LEAST) return null;
  const session = openSessions.get(paneId);
  return (
    <div
      data-testid="start-page"
      style={{ top: start.top, left }}
      className="@container absolute right-9 bottom-2 z-[6] flex flex-col gap-7 overflow-y-auto font-ui text-[13px] text-fg-muted"
    >
      {folders.length > 0 && (
        <Section title="Open a recent folder">
          {folders.map((f) => {
            const command = cdCommand(session?.shellName ?? '', f.path);
            return command === null ? null : (
              <Row
                key={f.path}
                title={`${f.path}\nRuns ${command}`}
                onClick={() => {
                  session?.run(command);
                }}
                right={f.used}
                about={gitText(f.git)}
              >
                <Folder size={15} aria-hidden className="shrink-0 text-accent" />
                <span className="truncate font-semibold text-fg">{folderName(f.path)}</span>
              </Row>
            );
          })}
        </Section>
      )}
      {!pro && (
        <Section title="Try one of these">
          {TRY.map(({ command, about }) => (
            <Row
              key={command}
              title="Puts it on the line. Press Enter to run it."
              onClick={() => {
                session?.insertCommand(command);
              }}
              about={about}
            >
              <code className="truncate font-mono text-fg">
                <span className="text-accent">{command.split(' ')[0]}</span>
                {command.slice(command.split(' ')[0]?.length)}
              </code>
            </Row>
          ))}
        </Section>
      )}
      {!pro && lesson && <NextLesson />}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="shrink-0">
      <h2 className="pb-2 text-[14.5px] font-semibold text-fg">{title}</h2>
      <ul>{children}</ul>
    </section>
  );
}

function Row(props: {
  title: string;
  about: string;
  right?: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <li className="border-t border-line">
      <button
        type="button"
        title={props.title}
        onMouseDown={(e) => {
          e.preventDefault(); // the input line keeps the keyboard
        }}
        onClick={props.onClick}
        className="grid w-full grid-cols-[minmax(0,1fr)_minmax(0,1fr)_6.5rem] @max-[420px]:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-center gap-3 rounded-[4px] py-2 text-left outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset"
      >
        <span className="flex min-w-0 items-center gap-2.5">{props.children}</span>
        <span
          className={props.right === undefined ? 'truncate @min-[420px]:col-span-2' : 'truncate'}
        >
          {props.about}
        </span>
        {props.right !== undefined && (
          <span className="truncate text-right tabular-nums @max-[420px]:hidden">
            {props.right}
          </span>
        )}
      </button>
    </li>
  );
}

/** The first lesson that isn't finished. */
export function NextLesson() {
  const beginner = useSettings((s) => s.settings.skill === 'beginner');
  const lesson = useLessons((s) => nextLesson(s.list?.lessons ?? [], beginner));
  useEffect(() => {
    if (useLessons.getState().list === null) void useLessons.getState().load();
  }, []);
  // The open list or lesson says it already.
  const open = useLessons((s) => s.open || s.current?.run.panel === true);
  if (!lesson || open) return null;
  return (
    <section aria-label="Your next lesson" className="shrink-0">
      <h2 className="flex items-center gap-2 text-[14.5px] font-semibold text-fg">
        <GraduationCap size={16} aria-hidden /> Your next lesson
      </h2>
      <p className="mt-2 font-semibold text-fg">{lesson.title}</p>
      <p>
        {lesson.about} {lesson.steps} steps, about {lesson.minutes} minutes.
      </p>
      <button
        type="button"
        onClick={() => void useLessons.getState().take(lesson.id)}
        className="mt-2 rounded-control border border-accent px-3 py-1 font-semibold text-accent transition-colors hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
      >
        {lesson.done === 0 ? 'Start lesson' : lesson.terminal ? 'Start it again' : 'Go on with it'}
      </button>
    </section>
  );
}
