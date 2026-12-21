import { useUi } from '../store/ui';
import { linkHint } from './linkActions';

/** A small hint by the pointer while it rests on a link: what a click will do. */
export function LinkHint() {
  const hovered = useUi((s) => s.hoveredLink);
  if (!hovered) return null;
  const { link, x, y } = hovered;
  const target = link.kind === 'url' ? link.url : link.info.path;
  return (
    <div
      role="tooltip"
      className="pointer-events-none fixed z-40 max-w-[28rem] animate-[fade-in_120ms_ease-out] rounded-control border border-line-strong bg-raised px-2.5 py-1.5 text-[11.5px] leading-snug shadow-lg"
      style={{ left: Math.min(x + 12, window.innerWidth - 300), top: y + 18 }}
    >
      <div className="truncate font-mono text-fg">{target}</div>
      <div className="text-fg-muted">{linkHint(link)}</div>
    </div>
  );
}
