/** Which Lumen window this UI runs in: the main window, or the drop-down ("quake") one. */
export type WindowKind = 'main' | 'quake';

function currentLabel(): string | undefined {
  const internals = (
    globalThis as {
      __TAURI_INTERNALS__?: { metadata?: { currentWindow?: { label?: string } } };
    }
  ).__TAURI_INTERNALS__;
  return internals?.metadata?.currentWindow?.label;
}

/** The drop-down window never saves or restores a session, and hides instead of quitting. */
export const WINDOW_KIND: WindowKind = currentLabel() === 'quake' ? 'quake' : 'main';
