/**
 * The action registry: every command Lumen can run, with its title, category and current
 * shortcut. Shortcuts, menus and the command palette all run actions
 * through here, so each feature is reachable by name.
 */
import {
  ACTION_IDS,
  ACTIONS,
  formatChord,
  type Action,
  type ActionId,
  type Keymap,
} from '../keys/keymap';
import { useSettings } from '../store/settings';
import { useTabs } from '../store/tabs';
import { useBuilder } from '../learn/builder';
import { askable, askForCommand, askWhyItFailed } from '../learn/ask';
import { useLessons } from '../learn/lessons';
import { useExplain, type Explained } from '../learn/explain';
import { focusedSession } from '../terminal/focused';
import { focusNextRegion } from '../a11y/regions';
import { useUi, type Tool } from '../store/ui';
import { newWorkflow, useWorkflows } from '../store/workflows';
import type { Os } from '../platform';

/** The newest command in the focused pane, when all of it is known. */
function lastCommand(): string | null {
  const block = focusedSession()?.blocks?.model.blocks.at(-1);
  return block === undefined || block.truncated ? null : block.command;
}

/** What is typed in the focused pane, else its last command. Not in SSH panes. */
function commandToExplain(): Explained | null {
  const session = focusedSession();
  const pane = session?.ptyPane;
  if (!session || pane === undefined || session.isRemote) return null;
  const command = session.typedCommand || lastCommand();
  return command === null ? null : { pane, command };
}

function toggleTool(wanted: Tool): void {
  const { toolsOpen, tool, showTool, closeTools } = useUi.getState();
  if (toolsOpen && tool === wanted) closeTools();
  else showTool(wanted);
}

/** Runs an action. Actions that don't apply right now (no tab, one pane) do nothing. */
export function runAction(action: Action): void {
  const ws = useTabs.getState();
  switch (action.type) {
    case 'newTab':
      ws.add();
      break;
    case 'closePane': {
      const tab = ws.tabs.find((t) => t.id === ws.activeId);
      if (tab) ws.closePane(tab.focusedPaneId);
      break;
    }
    case 'nextTab':
      ws.cycle(1);
      break;
    case 'prevTab':
      ws.cycle(-1);
      break;
    case 'selectTab':
      ws.activateIndex(action.index);
      break;
    case 'splitRight':
      ws.split('row');
      break;
    case 'splitDown':
      ws.split('column');
      break;
    case 'focusPane':
      ws.focusDirection(action.dir);
      break;
    case 'toggleZoom':
      ws.toggleZoom();
      break;
    case 'toggleBroadcast':
      ws.toggleBroadcast();
      break;
    case 'searchAll':
      useUi.getState().setSearchOpen(true);
      break;
    case 'history':
      useUi.getState().setHistoryOpen(true);
      break;
    case 'workflows':
      useWorkflows.getState().show({ kind: 'list' });
      break;
    case 'saveWorkflow': {
      const command = lastCommand();
      if (command !== null) useWorkflows.getState().show(newWorkflow(command));
      break;
    }
    case 'askAi': {
      const session = askable();
      if (session) askForCommand(session.pane);
      break;
    }
    case 'askAiFailure': {
      const session = askable();
      if (session?.failed) askWhyItFailed(session.pane, session.failed);
      break;
    }
    case 'agentPanel':
      useUi.getState().setAgentOpen(!useUi.getState().agentOpen);
      break;
    case 'gitPanel':
      toggleTool('git');
      break;
    case 'scriptsPanel':
      toggleTool('scripts');
      break;
    case 'dockerPanel':
      toggleTool('docker');
      break;
    case 'lessons':
      useLessons.getState().toggle();
      break;
    case 'buildCommand': {
      const session = focusedSession();
      if (session?.ptyPane === undefined) break;
      useBuilder.setState({ open: { pane: session.ptyPane, command: session.typedCommand } });
      break;
    }
    case 'explainCommand': {
      const what = commandToExplain();
      if (what) useExplain.setState({ open: what });
      break;
    }
    case 'editInShell':
      focusedSession()?.editInShell();
      break;
    case 'toggleInputBox': {
      const { settings, update } = useSettings.getState();
      update({ inputBox: !settings.inputBox });
      break;
    }
    case 'palette':
      useUi.getState().setPaletteOpen(true);
      break;
    case 'tour': {
      const { closeTools, setAgentOpen, setTour } = useUi.getState();
      useUi.getState().closePluginPanel();
      closeTools(); // it would be hidden behind them
      setAgentOpen(false);
      setTour({ step: 0, byHand: true });
      break;
    }
    case 'nextRegion':
      focusNextRegion();
      break;
    case 'sshServers':
      useUi.getState().openSettingsAt('ssh');
      break;
    case 'openSettings':
      useUi.getState().setSettingsOpen(!useUi.getState().settingsOpen);
      break;
    case 'find': {
      const tab = ws.tabs.find((t) => t.id === ws.activeId);
      if (tab) useUi.getState().openFind(tab.focusedPaneId);
      break;
    }
  }
}

/** Whether an action would do something now (for greying out palette entries). */
export function isAvailable(action: Action): boolean {
  const ws = useTabs.getState();
  const tab = ws.tabs.find((t) => t.id === ws.activeId);
  switch (action.type) {
    case 'closePane':
    case 'find':
    case 'splitRight':
    case 'splitDown':
      return tab !== undefined;
    case 'toggleZoom':
    case 'focusPane':
      return tab?.root.kind === 'split';
    case 'toggleBroadcast':
      return tab?.root.kind === 'split' || tab?.broadcast === true;
    case 'searchAll':
      return tab !== undefined;
    case 'nextTab':
    case 'prevTab':
      return ws.tabs.length > 1;
    case 'selectTab':
      return action.index < ws.tabs.length;
    case 'newTab':
    case 'openSettings':
    case 'sshServers':
    case 'nextRegion':
    case 'tour':
    case 'agentPanel':
    case 'gitPanel':
    case 'scriptsPanel':
    case 'dockerPanel':
    case 'lessons':
    case 'history':
    case 'workflows':
    case 'palette':
    case 'toggleInputBox':
      return true;
    case 'saveWorkflow':
      return lastCommand() !== null;
    case 'askAi':
      return askable() !== null;
    case 'askAiFailure':
      return askable()?.failed !== undefined;
    case 'buildCommand': {
      const session = focusedSession();
      return session?.ptyPane !== undefined && !session.isRemote;
    }
    case 'explainCommand':
      return commandToExplain() !== null;
    case 'editInShell':
      return focusedSession()?.boxActive === true;
  }
}

export interface PaletteEntry {
  id: ActionId;
  title: string;
  category: string;
  /** First shortcut, formatted for this OS. */
  shortcut?: string;
  run: () => void;
}

/** All actions with their current shortcut. O(actions + bindings). */
export function paletteEntries(keymap: Keymap, os: Os): PaletteEntry[] {
  const firstChord = new Map<ActionId, string>();
  for (const [chord, id] of keymap) if (!firstChord.has(id)) firstChord.set(id, chord);
  return ACTION_IDS.map((id) => {
    const { label, group, action } = ACTIONS[id];
    const chord = firstChord.get(id);
    return {
      id,
      title: label,
      category: group,
      ...(chord === undefined ? {} : { shortcut: formatChord(chord, os) }),
      run: () => {
        runAction(action);
      },
    };
  });
}
