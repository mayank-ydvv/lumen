/** Where the input box goes over the terminal grid, in pixels from the screen's top left. */
export interface Placement {
  left: number;
  top: number;
  width: number;
  maxHeight: number;
  /** It grew over the lines above, so it needs an edge of its own. */
  lifted: boolean;
}

export interface Grid {
  rows: number;
  cols: number;
  cellWidth: number;
  cellHeight: number;
}

/**
 * The box starts exactly where the shell's input would, and grows down. When it reaches the
 * bottom it grows up instead, over the output, and scrolls inside once it fills the screen.
 * `row` is the prompt's row in view (it may be outside when scrolled). O(1).
 */
export function placeBox(grid: Grid, row: number, col: number, contentHeight: number): Placement {
  const screen = grid.rows * grid.cellHeight;
  const height = Math.min(Math.max(contentHeight, grid.cellHeight), screen);
  const natural = row * grid.cellHeight;
  const inView = row >= 0 && row < grid.rows;
  const top = inView ? Math.min(natural, screen - height) : natural;
  return {
    left: col * grid.cellWidth,
    top,
    width: (grid.cols - col) * grid.cellWidth,
    maxHeight: screen,
    lifted: top < natural - 0.5,
  };
}

/** The framed box of the notebook page: empty lines above the prompt are its room. */
export interface FramePlacement {
  top: number;
  /** Pixels cut off at the bottom, when the prompt is scrolled out of view. */
  clip: number;
}

/**
 * The frame starts where the prompt's lines do (`natural`, pixels from the top of the pane) and
 * grows down; at the pane's bottom it moves up instead, over the output. With the prompt out of
 * view it leaves together with it. O(1).
 */
export function placeFrame(
  natural: number,
  height: number,
  pane: number,
  inView: boolean,
): FramePlacement {
  if (inView) return { top: Math.max(0, Math.min(natural, pane - height)), clip: 0 };
  return { top: natural, clip: Math.min(height, Math.max(0, natural + height - pane)) };
}
