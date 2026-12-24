/** The size to start the first shell with at the next launch, before its window is there. */

export interface Size {
  cols: number;
  rows: number;
}

const windowSize = () => `${String(window.innerWidth)}x${String(window.innerHeight)}`;

let opened: (Size & { window: string }) | undefined;

/** A shell starts in a pane of this size; the first one of this launch counts. */
export function shellStarts(cols: number, rows: number): void {
  opened ??= { cols, rows, window: windowSize() };
}

/** The window always opens at its standard size. While it still has that, the pane's size now is
 * the best guess; in a window that was resized, the size the first pane had at launch. */
export function nextSize(now: Size): Size {
  if (now.cols === 0 || !opened || opened.window === windowSize()) return now;
  return { cols: opened.cols, rows: opened.rows };
}
