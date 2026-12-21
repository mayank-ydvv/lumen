import { errorMessage } from '../ipc';
import { openPath, openUrl, revealPath } from '../ipc/pty';
import { OS } from '../platform';
import type { TermLink } from './linkProvider';
import { cdCommand, folderOf } from './links';
import type { TerminalSession } from './session';

/** The key held while clicking a link: Cmd on macOS, Ctrl elsewhere (as in Windows Terminal). */
export const LINK_MODIFIER = OS === 'macos' ? '⌘' : 'Ctrl';

export const REVEAL_LABEL =
  OS === 'macos'
    ? 'Show in Finder'
    : OS === 'windows'
      ? 'Show in Explorer'
      : 'Open containing folder';

export function hasLinkModifier(event: MouseEvent): boolean {
  return OS === 'macos' ? event.metaKey : event.ctrlKey;
}

/** One line under the pointer, teaching what a click will do. */
export function linkHint(link: TermLink): string {
  const click = `${LINK_MODIFIER}-click`;
  if (link.kind === 'url') return `${click} to open in your browser`;
  if (link.info.kind === 'dir') return `${click} to open folder`;
  if (link.info.kind === 'program')
    return `${click} to ${REVEAL_LABEL.toLowerCase()} — programs never run from a click`;
  return `${click} to open`;
}

function report(err: unknown): void {
  console.warn('[lumen] link:', errorMessage(err));
}

export function openLink(session: TerminalSession, link: TermLink): void {
  if (link.kind === 'url') {
    openUrl(link.url).catch(report);
    return;
  }
  const pane = session.ptyPane;
  if (pane !== undefined) openPath(pane, link.info.path).catch(report);
}

export function revealLink(session: TerminalSession, link: TermLink): void {
  const pane = session.ptyPane;
  if (link.kind === 'path' && pane !== undefined) revealPath(pane, link.info.path).catch(report);
}

export function copyLink(link: TermLink): void {
  const text = link.kind === 'url' ? link.url : link.info.path;
  navigator.clipboard.writeText(text).catch(report);
}

/**
 * The `cd` "cd here" would type, or `null` when it isn't offered: not a path, a full-screen
 * program owns the screen, or the shell is one Lumen can't quote for.
 */
export function cdHereCommand(session: TerminalSession, link: TermLink): string | null {
  if (link.kind !== 'path' || session.inAltScreen()) return null;
  return cdCommand(session.shellName, folderOf(link.info.path, link.info.kind === 'dir'));
}

/** Types the `cd` at the prompt without pressing Enter, so the user sees it and decides. */
export function cdHere(session: TerminalSession, link: TermLink): void {
  const command = cdHereCommand(session, link);
  if (command) session.paste(command);
}
