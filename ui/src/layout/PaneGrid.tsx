import { useRef, type PointerEvent } from 'react';
import { type Divider, layout } from '../layout/tree';
import { useTabs, type Tab } from '../store/tabs';
import { FindBar } from '../terminal/FindBar';
import { TerminalPane } from '../terminal/TerminalPane';
import { useUi } from '../store/ui';
import { BroadcastBar } from './BroadcastBar';
import { PaneMenu } from './PaneMenu';

const pct = (n: number) => `${String(n * 100)}%`;

/** Draggable line between two panes; a 9 px hit area around a 1 px rule. */
function DividerHandle({
  tabId,
  divider,
  container,
}: {
  tabId: string;
  divider: Divider;
  container: React.RefObject<HTMLDivElement | null>;
}) {
  const resize = useTabs((s) => s.resize);
  const { dir, area, at, splitId } = divider;
  const row = dir === 'row';

  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const box = container.current?.getBoundingClientRect();
    if (!box) return;
    const ratio = row
      ? (e.clientX - box.left - area.x * box.width) / (area.w * box.width)
      : (e.clientY - box.top - area.y * box.height) / (area.h * box.height);
    resize(tabId, splitId, ratio);
  };

  return (
    <div
      role="separator"
      aria-orientation={row ? 'vertical' : 'horizontal'}
      aria-label="Resize panes"
      onPointerDown={(e) => {
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={onMove}
      className={`group absolute z-10 flex items-center justify-center ${
        row
          ? 'w-[9px] -translate-x-1/2 cursor-col-resize'
          : 'h-[9px] -translate-y-1/2 cursor-row-resize'
      }`}
      style={
        row
          ? { left: pct(at), top: pct(area.y), height: pct(area.h) }
          : { top: pct(at), left: pct(area.x), width: pct(area.w) }
      }
    >
      <div
        className={`bg-line transition-colors duration-150 group-hover:bg-accent group-active:bg-accent ${
          row ? 'h-full w-px' : 'h-px w-full'
        }`}
      />
    </div>
  );
}

/**
 * A tab's panes. Panes render as one flat, keyed list positioned from the layout tree,
 * so splitting or closing a neighbour never remounts (and never kills) a terminal.
 */
export function PaneGrid({ tab, active }: { tab: Tab; active: boolean }) {
  const container = useRef<HTMLDivElement>(null);
  const focusPane = useTabs((s) => s.focusPane);
  const findPane = useUi((s) => s.findPane);
  const { panes, dividers } = layout(tab.root);
  const multi = panes.length > 1;
  const broadcast = multi && tab.broadcast === true;

  return (
    <div className="flex h-full w-full flex-col">
      {broadcast && <BroadcastBar panes={panes.length} focusedPaneId={tab.focusedPaneId} />}
      <div ref={container} className="relative w-full flex-1">
        {panes.map(({ id, rect }) => {
          const focused = id === tab.focusedPaneId;
          const hidden = tab.zoomed && !focused;
          const r = tab.zoomed && focused ? { x: 0, y: 0, w: 1, h: 1 } : rect;
          return (
            <PaneMenu key={id} paneId={id} zoomed={tab.zoomed} canZoom={multi}>
              <div
                className={`absolute ${hidden ? 'invisible' : ''}`}
                style={{ left: pct(r.x), top: pct(r.y), width: pct(r.w), height: pct(r.h) }}
                onMouseDownCapture={() => {
                  if (!focused) focusPane(id);
                }}
              >
                <TerminalPane paneId={id} focused={active && focused} />
                {findPane === id && !hidden && <FindBar paneId={id} />}
                {multi && !focused && !tab.zoomed && !broadcast && (
                  <div
                    aria-hidden
                    className="pointer-events-none absolute inset-0 z-20 bg-chrome/35"
                  />
                )}
                {broadcast && !hidden && (
                  <div
                    aria-hidden
                    className={`pointer-events-none absolute inset-px rounded-[3px] ring-1 ring-inset ${focused ? 'ring-warn/80' : 'ring-warn/30'}`}
                  />
                )}
              </div>
            </PaneMenu>
          );
        })}
        {!tab.zoomed &&
          dividers.map((d) => (
            <DividerHandle key={d.splitId} tabId={tab.id} divider={d} container={container} />
          ))}
      </div>
    </div>
  );
}
