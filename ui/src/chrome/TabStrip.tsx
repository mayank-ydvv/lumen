import { BookOpen, Columns2, Plus, Radio, Server, SquareTerminal, X } from 'lucide-react';
import { lessonRun } from '../learn/lessons';
import { sshHostId } from '../ssh/hosts';
import { useSshHosts } from '../store/sshHosts';
import { tabLabel, useTabs, type Tab } from '../store/tabs';
import { ShellMenu } from './ShellMenu';

function TabButton({ tab, active }: { tab: Tab; active: boolean }) {
  const activate = useTabs((s) => s.activate);
  const closeTab = useTabs((s) => s.close);
  const panes = useTabs((s) => s.panes);
  useSshHosts((s) => s.hosts); // SSH tabs are named after their host
  const label = tabLabel(tab, panes);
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
      role="tab"
      aria-selected={active}
      tabIndex={active ? 0 : -1}
      title={label}
      onMouseDown={(e) => {
        // Keep keyboard focus in the terminal; the active tab's terminal focuses itself.
        e.preventDefault();
        if (e.button === 0) activate(tab.id);
      }}
      onAuxClick={(e) => {
        if (e.button === 1) closeTab(tab.id);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') activate(tab.id);
      }}
      className={`group relative flex h-[30px] w-[200px] min-w-[96px] shrink items-center gap-2 rounded-tab pr-1.5 pl-3 transition-colors duration-150 ease-snappy focus-visible:outline-2 focus-visible:outline-accent ${
        active
          ? 'bg-canvas text-fg shadow-[0_1px_0_0_var(--color-line),inset_0_1px_0_0_rgb(255_255_255/0.04)]'
          : 'text-fg-muted hover:bg-raised hover:text-fg'
      }`}
    >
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
      <span className={`min-w-0 flex-1 truncate ${exited ? 'line-through opacity-60' : ''}`}>
        {label}
      </span>
      <button
        type="button"
        aria-label={`Close ${label}`}
        title="Close tab"
        onMouseDown={(e) => {
          e.stopPropagation();
        }}
        onClick={() => {
          closeTab(tab.id);
        }}
        className={`flex size-5 shrink-0 items-center justify-center rounded-control text-fg-muted transition-opacity duration-100 hover:bg-hover hover:text-fg focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-accent ${
          active ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
        }`}
      >
        <X size={13} strokeWidth={2} />
      </button>
      {active && (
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

  return (
    <div className="flex min-w-0 shrink items-center gap-1">
      <div role="tablist" aria-label="Tabs" className="flex min-w-0 shrink items-center gap-1">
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
