import { Bot, FolderGit2, Search, Settings2 } from 'lucide-react';
import { OS } from '../platform';
import { useUi } from '../store/ui';
import { WINDOW_KIND } from '../windowKind';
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
  const leftInset = OS === 'macos' && WINDOW_KIND === 'main' ? 'pl-[78px]' : 'pl-2';
  return (
    <header
      data-region="titlebar"
      data-tauri-drag-region
      className={`flex h-10 shrink-0 items-center bg-chrome ${leftInset} ${OS === 'windows' ? '' : 'pr-2'}`}
    >
      <TabStrip />
      <div data-tauri-drag-region className="h-full min-w-10 flex-1" />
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
      <ToolsButton />
      <AgentButton />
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
