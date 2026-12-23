import { FolderOpen, LoaderCircle, RefreshCw, ShieldAlert } from 'lucide-react';
import { useEffect } from 'react';
import { openUrl } from '../ipc/pty';
import { CourseInvite } from '../learn/CourseInvite';
import { inPanel, useLessons } from '../learn/lessons';
import type { AgentCheck, AgentResume, TrustItem } from '../ipc/agent';
import { flushSettings, useSettings } from '../store/settings';
import { useTabs } from '../store/tabs';
import { useUi } from '../store/ui';
import { Button, Problem } from '../workflows/ui';
import { IconButton, TextButton } from './parts';
import { useFiles } from './files';
import { PastList } from './PastList';
import { claudeInNewTab, useAgent } from './store';

const INSTALL = 'https://code.claude.com/docs/en/setup';

/** Before a session: what will run, where, and what has to be decided first. */
export function StartView({ ai }: { ai: boolean }) {
  const guided = useLessons((s) => inPanel(s.current));
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
      <p className="leading-relaxed">
        This panel runs Claude Code, the program installed on this computer. You see every change
        before it is made, and you can go back afterwards.
      </p>
      {!guided && (
        <CourseInvite
          text="Practise it first, in short lessons that start from zero. In practice nothing is sent, and it costs nothing."
          onTake={() => {
            // The lessons need the room; those in this panel open it again.
            useUi.getState().setAgentOpen(false);
          }}
        />
      )}
      {ai ? <Where /> : <TurnOn />}
    </div>
  );
}

function TurnOn() {
  const update = useSettings((s) => s.update);
  return (
    <div className="mt-4 rounded-control border border-line bg-raised p-3">
      <p className="font-medium">AI is switched off in Lumen</p>
      <p className="mt-1 leading-relaxed text-fg-muted">
        Turning it on starts nothing yet. You can switch it off again in Settings → AI, which also
        ends every session here.
      </p>
      <div className="mt-3 flex">
        <Button
          primary
          onClick={() => {
            update({ ai: true });
            void flushSettings();
          }}
        >
          Turn on AI
        </Button>
      </div>
    </div>
  );
}

function Where() {
  const { place, look } = useAgent();
  const pane = useTabs((s) => {
    const id = s.tabs.find((t) => t.id === s.activeId)?.focusedPaneId;
    // Also when its shell has started or ended.
    return id === undefined ? '' : `${id} ${s.panes[id]?.shell ?? ''}`;
  });
  useEffect(() => {
    void look();
  }, [look, pane]);
  if (place.at === 'looking') {
    return (
      <p className="mt-4 flex items-center gap-2 text-fg-muted">
        <LoaderCircle size={14} className="animate-spin" aria-hidden /> Looking at the folder…
      </p>
    );
  }
  if (place.at === 'problem') {
    return (
      <>
        <Problem>{place.message}</Problem>
        <div className="mt-3 flex">
          <Button onClick={() => void look()}>Look again</Button>
        </div>
      </>
    );
  }
  const { check } = place;
  return (
    <>
      <div className="mt-4 flex items-center gap-2 rounded-control border border-line bg-raised px-3 py-2">
        <FolderOpen size={15} className="shrink-0 text-accent" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="truncate font-mono text-[12px]" title={check.folder}>
            {check.folder}
          </p>
          <p className="text-[12px] text-fg-muted">
            {check.version === null
              ? 'Claude Code was not found'
              : `Claude Code ${check.version} · the folder of the focused terminal`}
          </p>
        </div>
        <IconButton label="Look at the terminal’s folder again" onClick={() => void look()}>
          <RefreshCw size={14} aria-hidden />
        </IconButton>
      </div>
      {check.version === null ? (
        <Missing />
      ) : check.supported ? (
        <Begin check={check} pane={place.pane} />
      ) : (
        <Old />
      )}
    </>
  );
}

function Missing() {
  return (
    <div className="mt-4 leading-relaxed">
      <p>
        Claude Code isn’t installed, or the terminal can’t find it. Install it, then look again. If
        it is updating itself, that takes up to a minute.
      </p>
      <p className="mt-2">
        <TextButton
          onClick={() => {
            openUrl(INSTALL).catch((err: unknown) => {
              console.warn('[lumen] could not open the link:', err);
            });
          }}
        >
          How to install Claude Code
        </TextButton>
      </p>
    </div>
  );
}

function Old() {
  return (
    <div className="mt-4 leading-relaxed">
      <p>This panel doesn’t know this version of Claude Code. It still works in a normal tab.</p>
      <div className="mt-3 flex">
        <Button primary onClick={claudeInNewTab}>
          Run it in a new tab
        </Button>
      </div>
    </div>
  );
}

function Begin({ check, pane }: { check: AgentCheck; pane: number }) {
  return (
    <>
      <Start check={check} />
      <PastList key={check.folder} pane={pane} />
    </>
  );
}

/** The buttons that start a session, after what has to be decided first. */
export function Start({ check, resume }: { check: AgentCheck; resume?: AgentResume }) {
  const { start, starting, showFiles } = useAgent();
  // The step of a lesson says it in simpler words.
  const guided = useLessons((s) => inPanel(s.current));
  const secrets = !guided && (
    <p className="mt-4 leading-relaxed text-fg-muted">
      Claude Code reads files in this folder and sends what it needs to Anthropic. Unlike Lumen’s
      own AI help, Lumen can’t take secrets out first. To keep a file such as{' '}
      <code className="font-mono text-fg">.env</code> private, block it in Claude Code’s own rules:{' '}
      <code className="font-mono text-fg">Read(./.env)</code> under “deny”.{' '}
      <TextButton
        onClick={() => {
          useFiles.setState({ page: 'permissions', scope: 'project', file: null });
          showFiles();
        }}
      >
        Open its rules
      </TextButton>
    </p>
  );
  if (check.undecided.length > 0) {
    return (
      <>
        <Trust items={check.undecided} />
        <div className="mt-3 flex flex-wrap gap-2">
          <Button
            primary
            disabled={starting}
            onClick={() => void start({ type: 'without' }, resume)}
          >
            Start without them
          </Button>
          <Button
            disabled={starting}
            onClick={() => void start({ type: 'trust', fingerprint: check.fingerprint }, resume)}
          >
            Trust this project and start
          </Button>
        </div>
        <p className="mt-2 text-[12px] leading-relaxed text-fg-muted">
          Without them, the project’s <code className="font-mono">CLAUDE.md</code> isn’t read
          either. Lumen asks again when these files change.
        </p>
        {!resume && secrets}
      </>
    );
  }
  return (
    <>
      {!resume && secrets}
      <div className="mt-4 flex">
        <Button primary disabled={starting} onClick={() => void start({ type: 'known' }, resume)}>
          {starting ? 'Starting…' : resume ? 'Go on with it' : 'Start a session'}
        </Button>
      </div>
      <p className="mt-2 text-[12px] text-fg-muted">
        Nothing is sent until you write {resume ? 'a' : 'the first'} message.
      </p>
    </>
  );
}

const KINDS: Record<TrustItem['kind'], string> = {
  command: 'Runs by itself',
  server: 'Starts or connects to a server',
  allowed: 'Is allowed without asking',
  setting: 'Other settings',
};

function Trust({ items }: { items: TrustItem[] }) {
  const kinds = (Object.keys(KINDS) as TrustItem['kind'][])
    .map((kind) => ({ kind, found: items.filter((i) => i.kind === kind) }))
    .filter(({ found }) => found.length > 0);
  return (
    <section
      aria-label="Settings of this project"
      className="mt-4 rounded-control border border-line-strong bg-raised p-3"
    >
      <h3 className="flex items-center gap-2 font-semibold">
        <ShieldAlert size={16} className="shrink-0 text-warn" aria-hidden />
        This project brings its own settings
      </h3>
      <p className="mt-1 leading-relaxed text-fg-muted">
        Claude Code would use them without asking. Trust them only if you know who wrote them.
      </p>
      <div className="mt-2 max-h-72 overflow-y-auto">
        {kinds.map(({ kind, found }) => (
          <div key={kind} className="mt-2">
            <h4 className="text-[12px] font-medium">{KINDS[kind]}</h4>
            <ul>
              {found.map((item, i) => (
                <li key={i} className="mt-1 rounded-[5px] bg-chrome px-2 py-1">
                  <span className="block font-mono text-[12px] break-all whitespace-pre-wrap select-text">
                    {item.text}
                  </span>
                  <span className="block text-[11.5px] break-all text-fg-muted">{item.file}</span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}
