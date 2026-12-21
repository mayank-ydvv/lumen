import {
  commands,
  type ExitStatus,
  type HistoryItem_Serialize,
  type HistoryRequest_Deserialize,
} from './bindings';

export type { ExitStatus };
export type HistoryRequest = HistoryRequest_Deserialize;

/** A finished command. Times and sizes are never NaN (the core sends whole numbers), so
 * specta's `number | null` is narrowed. */
export type HistoryItem = Omit<HistoryItem_Serialize, 'startedAt' | 'endedAt' | 'outputSize'> & {
  startedAt: number;
  endedAt: number;
  outputSize: number;
};

export interface HistoryPage {
  items: HistoryItem[];
  /** Pass as `before` for the next page; `null` after the last one. */
  next: number | null;
}

/** One page of command history, newest first (everything stays on this machine). */
export async function searchHistory(request: HistoryRequest): Promise<HistoryPage> {
  const page = await commands.historySearch(request);
  return {
    next: page.next,
    items: page.items.map((item) => ({
      ...item,
      startedAt: item.startedAt ?? 0,
      endedAt: item.endedAt ?? 0,
      outputSize: item.outputSize ?? 0,
    })),
  };
}

/** A command's saved output (first and last 16 KB as plain text); `null` once pruned. */
export async function blockOutput(id: number): Promise<string | null> {
  return commands.blockOutput(id);
}
