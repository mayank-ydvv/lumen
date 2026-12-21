// Terminal-pane IPC. Hides the channel plumbing from components.
import { Channel } from '@tauri-apps/api/core';
import {
  commands,
  events,
  type PathInfo,
  type PathOpened,
  type PtyInput,
  type SearchResults,
  type SpawnedPane,
} from './bindings';
import { sshHostId } from '../ssh/hosts';

export type { PtyInput, SpawnedPane };

/** Raw output arrives as an ArrayBuffer; older transports may deliver a byte array. */
type RawOutput = ArrayBuffer | number[];

function toBytes(data: RawOutput): Uint8Array {
  return data instanceof ArrayBuffer ? new Uint8Array(data) : Uint8Array.from(data);
}

/** What to start: a saved profile or detected shell id (default when absent), and a folder. */
export interface Launch {
  profile?: string | null;
  cwd?: string | null;
}

/**
 * Starts a shell in a new pane of `cols` × `rows` cells. `onOutput` receives every
 * output batch in order. Resolves to the pane id and shell name.
 */
export async function spawnPane(
  cols: number,
  rows: number,
  onOutput: (data: Uint8Array) => void,
  launch: Launch = {},
): Promise<SpawnedPane> {
  const output = new Channel<RawOutput>((data) => {
    onOutput(toBytes(data));
  });
  const hostId = sshHostId(launch.profile);
  if (hostId !== undefined) {
    return commands.sshOpen({ hostId, cols, rows, output: output.toJSON() });
  }
  return commands.ptySpawn({
    cols,
    rows,
    output: output.toJSON(),
    profile: launch.profile ?? null,
    cwd: launch.cwd ?? null,
  });
}

/** The pane shell's current folder, when the OS can tell (not on Windows). */
export async function paneCwd(pane: number): Promise<string | null> {
  return commands.ptyCwd(pane);
}

export async function writePane(pane: number, input: PtyInput): Promise<void> {
  await commands.ptyWrite(pane, input);
}

/** Matching lines from every pane's recent output (the core's text mirror). */
export async function searchPanes(
  query: string,
  options: { caseSensitive: boolean; wholeWord: boolean; regex: boolean },
): Promise<SearchResults> {
  return commands.searchPanes(query, options);
}

/** Broadcast input: the same keystrokes to several panes in one call. */
export async function writePanes(panes: number[], input: PtyInput): Promise<void> {
  await commands.ptyWriteMany(panes, input);
}

export async function resizePane(pane: number, cols: number, rows: number): Promise<void> {
  await commands.ptyResize(pane, cols, rows);
}

export async function ackPane(pane: number, bytes: number): Promise<void> {
  await commands.ptyAck(pane, bytes);
}

export async function killPane(pane: number): Promise<void> {
  await commands.ptyKill(pane);
}

/** Calls `cb` when the pane's process exits. Resolves to an unsubscribe function. */
export async function onPaneExit(
  pane: number,
  cb: (code: number | null) => void,
): Promise<() => void> {
  return events.ptyExited.listen((event) => {
    if (event.payload.pane === pane) cb(event.payload.code);
  });
}

/** Turns an xterm `onBinary` string (one char per byte) into bytes. */
export function binaryStringToBytes(data: string): number[] {
  return Array.from(data, (ch) => ch.charCodeAt(0) & 0xff);
}

/** Which of `paths` (as printed in `pane`) exist locally; `null` for the rest. At most 32. */
export async function statPaths(pane: number, paths: string[]): Promise<(PathInfo | null)[]> {
  return commands.pathsStat(pane, paths);
}

/** Opens an http(s) link in the default browser; the core refuses anything else. */
export async function openUrl(url: string): Promise<void> {
  await commands.linkOpenUrl(url);
}

/** Opens a path printed in `pane`; programs are revealed, never run. */
export async function openPath(pane: number, path: string): Promise<PathOpened> {
  return commands.pathOpen(pane, path);
}

/** Shows a path printed in `pane` in Finder / Explorer. */
export async function revealPath(pane: number, path: string): Promise<void> {
  await commands.pathReveal(pane, path);
}
