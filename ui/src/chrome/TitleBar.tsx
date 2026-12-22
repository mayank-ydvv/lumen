import { Search, Settings2 } from 'lucide-react';
import { OS } from '../platform';
import { useUi } from '../store/ui';
import { WINDOW_KIND } from '../windowKind';
import { TabStrip } from './TabStrip';
import { WindowControls } from './WindowControls';

/**
 * Window chrome with the tabs built in. The bar itself is the window's drag handle
 * (`data-tauri-drag-region` applies to the element it is on, not to its children).
 * macOS keeps its traffic lights over the bar's left edge; Windows gets Lumen-drawn
 * controls; Linux keeps native decorations above this bar.
 */
export function TitleBar() {
  // The drop-down window has no title-bar buttons to make room for.
  const leftInset = OS === 'macos' && WINDOW_KIND === 'main' ? 'pl-[78px]' : 'pl-2';
  return (
    <header
      data-tauri-drag-region
      className={`flex h-10 shrink-0 items-center bg-chrome ${leftInset} ${OS === 'windows' ? '' : 'pr-2'}`}
    >
      <TabStrip />
      <div data-tauri-drag-region className="h-full min-w-10 flex-1" />
      <button
        type="button"
        aria-label="Command palette"
        title={`Everything Lumen can do (${OS === 'macos' ? '⌘K' : 'Ctrl+Shift+P'})`}
        onMouseDown={(e) => {
          e.preventDefault();
        }}
        onClick={() => {
          useUi.getState().setPaletteOpen(true);
        }}
        className="mr-1 grid size-7 place-items-center rounded-control text-fg-faint transition-colors duration-150 hover:bg-hover hover:text-fg"
      >
        <Search size={15} aria-hidden />
      </button>
      <button
        type="button"
        aria-label="Settings"
        title={OS === 'macos' ? 'Settings (⌘,)' : 'Settings (Ctrl+,)'}
        onMouseDown={(e) => {
          e.preventDefault(); // keep focus in the terminal
        }}
        onClick={() => {
          useUi.getState().setSettingsOpen(true);
        }}
        className="mr-1 grid size-7 place-items-center rounded-control text-fg-faint transition-colors duration-150 hover:bg-hover hover:text-fg"
      >
        <Settings2 size={15} aria-hidden />
      </button>
      {OS === 'windows' && WINDOW_KIND === 'main' && <WindowControls />}
    </header>
  );
}
