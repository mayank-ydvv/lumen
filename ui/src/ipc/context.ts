import { commands, type PaneContext_Serialize } from './bindings';

export type PaneContext = PaneContext_Serialize;

/** The git state and Node version of the folder a pane's shell is in. */
export const paneContext = (pane: number): Promise<PaneContext> => commands.paneContext(pane);
