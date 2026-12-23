/** What plugins can do to the terminal, with the last checks. */
import { focusNextRegion } from '../a11y/regions';
import { surfaces, textColors } from '../design/applyTheme';
import { pluginMay, type PluginInfo } from '../ipc/plugins';
import { focusedSession } from '../terminal/focused';
import type { TerminalSession } from '../terminal/session';
import type { Theme } from '../themes';
import type { Effects, LastCommand } from './bridge';
import { usePlugins } from './store';

/** Start and end of an output longer than this are kept. */
const HALF_OUTPUT = 32 * 1024;

export function clip(output: string): string {
  if (output.length <= 2 * HALF_OUTPUT) return output;
  return `${output.slice(0, HALF_OUTPUT)}\n[…]\n${output.slice(-HALF_OUTPUT)}`;
}

function terminal(): TerminalSession {
  const session = focusedSession();
  if (session?.ptyPane === undefined) throw new Error('There is no running terminal in front.');
  if (session.isRemote) throw new Error('Plugins can’t use a connection to another computer.');
  return session;
}

function lastCommand(): LastCommand | null {
  const view = terminal().blocks;
  const block = view?.model.blocks.filter((b) => b.end !== null).at(-1);
  if (!view || !block || block.command === null || block.truncated) return null;
  return { command: block.command, output: clip(view.outputText(block)), exit: block.exit };
}

/** Characters that can't be seen, or that change the order in which a line is read. */
const HIDDEN = /[\p{C}\u2028\u2029]/u;

export function insert(text: string): void {
  // First of all: with them, a command could look like another one.
  if (HIDDEN.test(text)) throw new Error('Give one line, without hidden characters.');
  const session = terminal();
  if (session.typedCommand !== '') throw new Error('There is already text at the prompt.');
  if (!session.insertCommand(text)) throw new Error('The text can’t go to the prompt now.');
}

export function effectsFor(plugin: PluginInfo): Effects {
  const { show, stop, openPanel } = usePlugins.getState();
  return {
    may: (permission) => pluginMay(plugin.id, permission),
    lastCommand,
    insert,
    notify: (text) => {
      show({ from: plugin.name, text });
    },
    openPanel: () => {
      openPanel(plugin.id);
    },
    leave: focusNextRegion,
    stop: (why) => {
      stop(plugin.id);
      show({ from: plugin.name, text: `Stopped. ${why}` });
    },
  };
}

/** The colours a plugin's page gets. */
export function pageTheme(theme: Theme): object {
  const { text, muted, accent } = textColors(theme);
  const [border = '', background = '', surface = ''] = surfaces(theme, accent);
  return { kind: theme.kind, background, surface, text, muted, accent, border };
}
