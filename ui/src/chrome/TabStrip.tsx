import { BookOpen, Columns2, Plus, Radio, Server, SquareTerminal, X } from 'lucide-react';
import type { KeyboardEvent } from 'react';
import { focusedSession } from '../terminal/focused';
import { lessonRun } from '../learn/lessons';
import { sshHostId } from '../ssh/hosts';
import { useSshHosts } from '../store/sshHosts';
import { useLook } from '../store/settings';
import { folderLabel, tabLabel, useTabs, type Tab } from '../store/tabs';
import { ShellMenu } from './ShellMenu';

/** Arrow keys, Home and End move between tabs without opening them. */
function moveAlong(e: KeyboardEvent<HTMLElement>): void {
  const all = [
    ...(e.currentTarget
      .closest('[role="tablist"]')
      ?.querySelectorAll<HTMLElement>('[role="tab"]') ?? []),
  ];
  const at = all.indexOf(e.currentTarget);
  const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: all.length - 1 }[e.key];
  if (to === undefined) return;
  e.preventDefault();
  all[(to + all.length) % all.length]?.focus();
}

function TabButton({ tab, active }: { tab: Tab; active: boolean }) {
  const activate = useTabs((s) => s.activate);
  const closeTab = useTabs((s) => s.close);
  const panes = useTabs((s) => s.panes);
  useSshHosts((s) => s.hosts); // SSH tabs are named after their host
  const look = useLook();
  const notebook = look === 'notebook';
  const minimal = look === 'minimal';
  const named = notebook || minimal;
  const label = named ? folderLabel(tab, panes) : tabLabel(tab, panes);
  const remote = sshHostId(panes[tab.focusedPaneId]?.profile) !== undefined;
  const lesson = lessonRun(panes[tab.focusedPaneId]?.profile) !== undefined;
  const exited = panes[tab.focusedPaneId]?.exitCode !== undefined;
  const split = tab.root.kind === 'split';
  const broadcasting = split && tab.broadcast === true;
  const Icon = broadcasting
    ? Radio
    : split
      ? Columns2
      : remote
        ? Server
        : lesson
          ? BookOpen
          : SquareTerminal;

  return (
    <div
      role="presentation"
      title={named ? (panes[tab.focusedPaneId]?.cwd ?? label) : label}
      onAuxClick={(e) => {
        if (e.button === 1) closeTab(tab.id);
      }}
      className={`group relative flex shrink items-center pr-1.5 transition-colors duration-150 ease-snappy ${
        minimal
          ? 'h-8 max-w-[220px] min-w-[56px] text-[13px]'
          : notebook
            ? 'h-[33px] max-w-[220px] min-w-[72px] self-end rounded-t-tab'
            : 'h-[30px] w-[200px] min-w-[96px] rounded-tab'
      } ${
        minimal
          ? active
            ? 'text-bright'
            : 'text-fg-muted hover:text-fg'
          : active && notebook
            ? 'bg-canvas font-semibold text-fg'
            : active
              ? 'bg-canvas text-fg shadow-[0_1px_0_0_var(--color-line),inset_0_1px_0_0_rgb(255_255_255/0.04)]'
              : 'text-fg-muted hover:bg-raised hover:text-fg'
      }`}
    >
      <div
        role="tab"
        id={`tab-${tab.id}`}
        aria-selected={active}
        aria-keyshortcuts="Delete"
        tabIndex={active ? 0 : -1}
        onMouseDown={(e) => {
          // Keep keyboard focus in the terminal; the active tab's terminal focuses itself.
          e.preventDefault();
          if (e.button === 0) activate(tab.id);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            activate(tab.id);
            focusedSession()?.focus();
          } else if (e.key === 'Delete') closeTab(tab.id);
          else moveAlong(e);
        }}
        className="flex h-full min-w-0 flex-1 items-center gap-2 rounded-tab pr-1 pl-3 focus-visible:outline-2 focus-visible:outline-accent"
      >
        {/* A folder's name needs no picture; servers, lessons and splits do. */}
        {!(named && Icon === SquareTerminal) && (
          <Icon
            size={14}
            strokeWidth={1.75}
            aria-hidden
            className={
              broadcasting
                ? 'text-warn'
                : active
                  ? 'text-accent'
                  : exited
                    ? 'text-fg-faint'
                    : 'text-fg-muted'
            }
          />
        )}
        <span className={`min-w-0 flex-1 truncate ${exited ? 'line-through opacity-60' : ''}`}>
          {label}
        </span>
      </div>
      {/* For the mouse: with the keyboard, Delete closes the tab. */}
      <button
        type="button"
        aria-hidden
        tabIndex={-1}
        title={`Close ${label}`}
        onMouseDown={(e) => {
          e.stopPropagation();
        }}
        onClick={() => {
          closeTab(tab.id);
        }}
        className={`flex size-5 shrink-0 items-center justify-center rounded-control text-fg-muted transition-opacity duration-100 hover:bg-hover hover:text-fg ${
          active && !minimal ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
        }`}
      >
        <X size={13} strokeWidth={2} />
      </button>
      {active && !named && (
        <span
          aria-hidden
          className="pointer-events-none absolute -bottom-px left-1/2 h-[2px] w-8 -translate-x-1/2 rounded-full bg-accent shadow-[0_0_10px_1px_var(--color-accent-glow)]"
        />
      )}
    </div>
  );
}

/** The tabs plus the new-tab button. */
export function TabStrip() {
  const tabs = useTabs((s) => s.tabs);
  const activeId = useTabs((s) => s.activeId);
  const newTab = useTabs((s) => s.add);
  const notebook = useLook() === 'notebook';

  return (
    <div className={`flex min-w-0 shrink items-center gap-1 ${notebook ? 'h-full' : ''}`}>
      <div
        role="tablist"
        aria-label="Tabs"
        className={`flex min-w-0 shrink items-center gap-1 ${notebook ? 'h-full' : ''}`}
      >
        {tabs.map((tab) => (
          <TabButton key={tab.id} tab={tab} active={tab.id === activeId} />
        ))}
      </div>
      <button
        type="button"
        aria-label="New tab"
        title="New tab"
        onMouseDown={(e) => {
          e.preventDefault(); // the new tab's terminal takes focus when it opens
        }}
        onClick={() => {
          newTab();
        }}
        className="flex size-7 shrink-0 items-center justify-center rounded-control text-fg-muted transition-colors duration-100 hover:bg-raised hover:text-fg focus-visible:outline-2 focus-visible:outline-accent"
      >
        <Plus size={16} strokeWidth={1.75} />
      </button>
      <ShellMenu />
    </div>
  );
}
