import {
  Bot,
  Container,
  FolderGit2,
  GitBranch,
  GraduationCap,
  Play,
  Search,
  Settings2,
  type LucideIcon,
} from 'lucide-react';
import { OS } from '../platform';
import { useLessons } from '../learn/lessons';
import { useLook } from '../store/settings';
import { useTabs } from '../store/tabs';
import { useUi, type Tool } from '../store/ui';
import { WINDOW_KIND } from '../windowKind';
import { useGitChanges } from './gitChanges';
import { TabStrip } from './TabStrip';
import { WindowControls } from './WindowControls';

/**
 * Window chrome with the tabs built in. The bar itself is the window's drag handle
 * (`data-tauri-drag-region` applies to the element it is on, not to its children).
 * macOS keeps its traffic lights over the bar's left edge; Windows gets Lumen-drawn
 * controls; Linux keeps native decorations above this bar.
 */
export function TitleBar() {
  // The drop-down window has no title-bar buttons to make room for.
  const look = useLook();
  const named = look !== 'classic';
  const minimal = look === 'minimal';
  const leftInset =
    OS === 'macos' && WINDOW_KIND === 'main' ? (named ? 'pl-[88px]' : 'pl-[78px]') : 'pl-2';
  return (
    <header
      data-region="titlebar"
      data-tauri-drag-region
      className={`flex shrink-0 items-center ${minimal ? 'h-11 bg-canvas font-mono' : 'h-10 bg-chrome'} ${leftInset} ${OS === 'windows' ? '' : 'pr-2'}`}
    >
      <TabStrip />
      <div data-tauri-drag-region className="h-full min-w-10 flex-1" />
      {named && <NamedButtons quiet={minimal} />}
      <button
        type="button"
        aria-label="Command palette"
        title={`Everything Lumen can do (${OS === 'macos' ? '⌘K' : 'Ctrl+Shift+P'})`}
        onMouseDown={(e) => {
          e.preventDefault();
        }}
        onClick={() => {
          useUi.getState().setPaletteOpen(true);
        }}
        className="mr-1 grid size-7 place-items-center rounded-control text-fg-faint transition-colors duration-150 hover:bg-hover hover:text-fg"
      >
        <Search size={15} aria-hidden />
      </button>
      {!named && (
        <>
          <ToolsButton />
          <AgentButton />
        </>
      )}
      <button
        type="button"
        aria-label="Settings"
        title={OS === 'macos' ? 'Settings (⌘,)' : 'Settings (Ctrl+,)'}
        onMouseDown={(e) => {
          e.preventDefault(); // keep focus in the terminal
        }}
        onClick={() => {
          useUi.getState().setSettingsOpen(true);
        }}
        className="mr-1 grid size-7 place-items-center rounded-control text-fg-faint transition-colors duration-150 hover:bg-hover hover:text-fg"
      >
        <Settings2 size={15} aria-hidden />
      </button>
      {OS === 'windows' && WINDOW_KIND === 'main' && <WindowControls />}
    </header>
  );
}

/** What Lumen can do, by name; only icons when the window is narrow. */
function NamedButtons({ quiet }: { quiet: boolean }) {
  const open = useUi((s) => (s.toolsOpen ? s.tool : null));
  const agent = useUi((s) => s.agentOpen);
  const waiting = useUi((s) => s.agentWaiting);
  const lessons = useLessons((s) => s.open);
  const changes = useGitChanges((s) => s.files);
  const pane = useTabs((s) => s.tabs.find((t) => t.id === s.activeId)?.focusedPaneId);
  const files = pane === undefined ? 0 : (changes[pane] ?? 0);
  const toggle = (tool: Tool) => () => {
    const { showTool, closeTools } = useUi.getState();
    if (open === tool) closeTools();
    else showTool(tool);
  };
  return (
    <nav
      aria-label="Panels"
      className={`flex shrink-0 items-center ${quiet ? 'mr-0.5 gap-1' : 'mr-2 gap-0.5'}`}
    >
      <NamedButton
        quiet={quiet}
        icon={GitBranch}
        name="Git"
        title={files > 0 ? `Git: ${String(files)} changed` : 'Git'}
        on={open === 'git'}
        onClick={toggle('git')}
        badge={files > 0 ? String(Math.min(files, 999)) : undefined}
      />
      <NamedButton
        quiet={quiet}
        icon={Container}
        name="Docker"
        title="Docker containers"
        on={open === 'docker'}
        onClick={toggle('docker')}
      />
      <NamedButton
        quiet={quiet}
        icon={Play}
        name="Scripts"
        title="This project’s scripts"
        on={open === 'scripts'}
        onClick={toggle('scripts')}
      />
      <NamedButton
        quiet={quiet}
        icon={Bot}
        name="Agent"
        title={waiting ? 'The agent is waiting for your answer' : 'Agent panel (runs Claude Code)'}
        on={agent}
        onClick={() => {
          useUi.getState().setAgentOpen(!agent);
        }}
        badge={waiting ? '!' : undefined}
      />
      <NamedButton
        quiet={quiet}
        icon={GraduationCap}
        name="Lessons"
        title="Lessons in a practice folder"
        on={lessons}
        onClick={() => {
          useLessons.getState().toggle();
        }}
      />
    </nav>
  );
}

function NamedButton(props: {
  icon: LucideIcon;
  name: string;
  title: string;
  on: boolean;
  onClick: () => void;
  badge?: string | undefined;
  /** Only the icon, whatever the window's width. */
  quiet: boolean;
}) {
  const { icon: Icon, name, badge } = props;
  return (
    <button
      type="button"
      aria-pressed={props.on}
      title={props.title}
      onMouseDown={(e) => {
        e.preventDefault(); // keep focus in the terminal
      }}
      onClick={props.onClick}
      className={`flex h-7 items-center gap-1.5 rounded-control px-2 text-[13px] transition-colors duration-150 hover:bg-hover hover:text-fg focus-visible:outline-2 focus-visible:outline-accent ${props.on ? 'bg-hover text-fg' : 'text-fg-muted'}`}
    >
      <Icon size={15} aria-hidden />
      <span className={props.quiet ? 'sr-only' : 'max-[960px]:sr-only'}>{name}</span>
      {badge !== undefined && (
        <>
          <span className="sr-only">
            {badge === '!' ? ', waiting for you' : `, ${badge} changed`}
          </span>
          <span
            aria-hidden
            className={
              props.quiet && badge !== '!'
                ? 'text-[11.5px] tabular-nums'
                : 'min-w-[18px] rounded-full bg-accent px-1 text-center text-[11px] leading-[18px] font-semibold text-canvas tabular-nums'
            }
          >
            {badge}
          </span>
        </>
      )}
    </button>
  );
}

/** Opens the project panel at the tab that was used last. */
function ToolsButton() {
  const open = useUi((s) => s.toolsOpen);
  return (
    <button
      type="button"
      aria-label="Project panel"
      aria-pressed={open}
      title="Project panel (Git, scripts, Docker)"
      onMouseDown={(e) => {
        e.preventDefault();
      }}
      onClick={() => {
        const { tool, showTool, closeTools } = useUi.getState();
        if (open) closeTools();
        else showTool(tool);
      }}
      className={`mr-1 grid size-7 place-items-center rounded-control transition-colors duration-150 hover:bg-hover hover:text-fg ${open ? 'bg-hover text-fg' : 'text-fg-faint'}`}
    >
      <FolderGit2 size={15} aria-hidden />
    </button>
  );
}

/** Opens the Agent panel; a dot says that a session waits for an answer. */
function AgentButton() {
  const open = useUi((s) => s.agentOpen);
  const waiting = useUi((s) => s.agentWaiting);
  return (
    <button
      type="button"
      aria-label={waiting ? 'Agent panel, waiting for you' : 'Agent panel'}
      aria-pressed={open}
      title={waiting ? 'The agent is waiting for your answer' : 'Agent panel (runs Claude Code)'}
      onMouseDown={(e) => {
        e.preventDefault();
      }}
      onClick={() => {
        useUi.getState().setAgentOpen(!open);
      }}
      className={`relative mr-1 grid size-7 place-items-center rounded-control transition-colors duration-150 hover:bg-hover hover:text-fg ${open ? 'bg-hover text-fg' : 'text-fg-faint'}`}
    >
      <Bot size={15} aria-hidden />
      {waiting && (
        <span aria-hidden className="absolute top-1 right-1 size-1.5 rounded-full bg-accent" />
      )}
    </button>
  );
}
