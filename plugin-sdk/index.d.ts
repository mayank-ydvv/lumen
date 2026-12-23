/**
 * What a Lumen plugin's code can use. Lumen defines `lumen` before the plugin's code runs, so
 * nothing is imported at run time; this package holds types only.
 *
 * The `main` script runs in a thread of its own, without a page (`document`). A panel is a page.
 */

/** The last command of the terminal in front. */
export interface LastCommand {
  command: string;
  /** What it printed, as plain text; the middle is left out if it was long. */
  output: string;
  /** `null` while unknown. */
  exit: number | null;
}

/** The colours in use, also set as `--lumen-background` and so on in a panel's page. */
export interface PluginTheme {
  kind: 'dark' | 'light';
  background: string;
  surface: string;
  text: string;
  muted: string;
  accent: string;
  border: string;
}

export interface Lumen {
  /** Answers a command listed in `lumen-plugin.json`. A rejected promise is shown as an error. */
  onCommand(id: string, handler: () => void | Promise<void>): void;
  /**
   * The last finished command; `null` if there is none or its text isn't known. Needs
   * `pty.read`, and works only in local terminals, while one of the plugin's commands runs or
   * its panel is open.
   */
  lastCommand(): Promise<LastCommand | null>;
  /** Puts one line of text at the prompt. It is never run. Needs `pty.write`. */
  insert(text: string): Promise<void>;
  /** Shows a short message with the plugin's name. */
  notify(text: string): Promise<void>;
  /** Opens the plugin's own panel. */
  openPanel(): Promise<void>;
  /** Calls `watcher` now and whenever the colours change. Returns a function that stops it. */
  onTheme(watcher: (theme: PluginTheme) => void): () => void;
}

declare global {
  const lumen: Lumen;
}
