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
