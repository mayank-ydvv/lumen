import { OS } from '../platform';
import { TabStrip } from './TabStrip';
import { WindowControls } from './WindowControls';

/**
 * Window chrome with the tabs built in. The bar itself is the window's drag handle
 * (`data-tauri-drag-region` applies to the element it is on, not to its children).
 * macOS keeps its traffic lights over the bar's left edge; Windows gets Lumen-drawn
 * controls; Linux keeps native decorations above this bar.
 */
export function TitleBar() {
  const leftInset = OS === 'macos' ? 'pl-[78px]' : 'pl-2';
  return (
    <header
      data-tauri-drag-region
      className={`flex h-10 shrink-0 items-center bg-chrome ${leftInset} ${OS === 'windows' ? '' : 'pr-2'}`}
    >
      <TabStrip />
      <div data-tauri-drag-region className="h-full min-w-10 flex-1" />
      {OS === 'windows' && <WindowControls />}
    </header>
  );
}
