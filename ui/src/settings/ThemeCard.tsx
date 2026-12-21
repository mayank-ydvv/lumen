import { Check } from 'lucide-react';
import type { Theme } from '../themes';

/** A small terminal mock in the theme's own colours. */
export function ThemeCard({
  theme,
  selected,
  onSelect,
}: {
  theme: Theme;
  selected: boolean;
  onSelect: () => void;
}) {
  const t = theme.terminal;
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      aria-label={theme.name}
      onClick={onSelect}
      className={`group relative overflow-hidden rounded-tab border text-left transition-[border-color,box-shadow] duration-150 outline-none focus-visible:ring-2 focus-visible:ring-accent-glow ${
        selected
          ? 'border-accent shadow-[0_0_0_1px_var(--color-accent)]'
          : 'border-line hover:border-line-strong'
      }`}
    >
      <div
        className="px-2.5 py-2 font-mono text-[10.5px] leading-[1.45]"
        style={{ background: t.background, color: t.foreground }}
        aria-hidden
      >
        <div>
          <span style={{ color: theme.accent }}>❯</span>{' '}
          <span style={{ color: t.cyan }}>~/app</span>{' '}
          <span style={{ color: t.brightBlack }}>main</span> git st
        </div>
        <div>
          <span style={{ color: t.red }}>M</span> src/index.ts
        </div>
        <div>
          <span style={{ color: t.green }}>A</span> <span style={{ color: t.blue }}>docs/</span>
          <span style={{ color: t.yellow }}>notes</span>
          <span style={{ color: t.magenta }}>.md</span>
        </div>
        <div className="mt-1 flex gap-[3px]">
          {[t.red, t.green, t.yellow, t.blue, t.magenta, t.cyan].map((c, i) => (
            <span key={i} className="h-1.5 flex-1 rounded-full" style={{ background: c }} />
          ))}
        </div>
      </div>
      <div className="flex items-center justify-between bg-raised px-2.5 py-1.5">
        <span className="truncate text-fg">{theme.name}</span>
        {selected && <Check size={13} className="shrink-0 text-accent" aria-hidden />}
      </div>
    </button>
  );
}
