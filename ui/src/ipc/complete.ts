import {
  commands,
  type LineCompletion,
  type LineSuggestion,
  type SuggestionKind,
} from './bindings';

export type { LineCompletion, LineSuggestion, SuggestionKind };

/** What can come after `before`, the text up to the cursor; `asked` when Tab was pressed. */
export const completeLine = (
  pane: number,
  before: string,
  asked: boolean,
): Promise<LineCompletion> => commands.completeLine(pane, before, asked);
