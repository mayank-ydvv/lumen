// Terminal-pane IPC. Hides the channel plumbing from components.
import { Channel } from '@tauri-apps/api/core';
import {
  commands,
  events,
  type PathInfo,
  type PathOpened,
  type PtyInput,
  type SearchResults,
  type ShellEvent_Serialize,
  type SpawnedPane,
} from './bindings';
import { sshHostId } from '../ssh/hosts';

export type { PtyInput, SpawnedPane };

/** A shell-integration event (prompt, command, exit code, folder) at a byte offset. */
export type ShellEvent = ShellEvent_Serialize;

/** One output message from the core. */
export interface PaneOutput {
  /** Terminal bytes to draw, with shell-integration markers removed. */
  data: Uint8Array;
  /** Events with offsets into `data`. */
  events: ShellEvent[];
  /** Bytes to ack for flow control (the raw count, markers included). */
  consumed: number;
}

/** Raw output arrives as an ArrayBuffer; older transports may deliver a byte array. */
type RawOutput = ArrayBuffer | number[];

function toBytes(data: RawOutput): Uint8Array {
  return data instanceof ArrayBuffer ? new Uint8Array(data) : Uint8Array.from(data);
}

/**
 * Reads a framed message: `[u32 LE consumed][u32 LE n][n bytes JSON events][data]`
 * (`frame` in `src-tauri/src/ipc/pty.rs`). The data is a view, not a copy. O(n) only in
 * the event JSON, which is empty for most messages.
 */
export function unframe(bytes: Uint8Array): PaneOutput {
  if (bytes.byteLength < 8) return { data: bytes, events: [], consumed: bytes.byteLength };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const consumed = view.getUint32(0, true);
  const n = Math.min(view.getUint32(4, true), bytes.byteLength - 8);
  const events =
    n === 0 ? [] : (JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + n))) as ShellEvent[]);
  return { data: bytes.subarray(8 + n), events, consumed };
}

/** What to start: a saved profile or detected shell id (default when absent), and a folder. */
export interface Launch {
  profile?: string | null;
  cwd?: string | null;
}

/**
 * Starts a shell in a new pane of `cols` × `rows` cells. `onOutput` receives every
 * output message in order. Resolves to the pane id and shell name.
 */
export async function spawnPane(
  cols: number,
  rows: number,
  onOutput: (output: PaneOutput) => void,
  launch: Launch = {},
): Promise<SpawnedPane> {
  const output = new Channel<RawOutput>((data) => {
    onOutput(unframe(toBytes(data)));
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
/** A long command ended while the window wasn't focused; the core decides whether to notify. */
export async function commandEnded(
  pane: number,
  command: string | null,
  exit: number | null,
  seconds: number,
): Promise<void> {
  await commands.commandEnded(pane, command, exit, seconds);
}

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
