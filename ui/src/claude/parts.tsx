import type { ReactNode } from 'react';

const ring = 'outline-none focus-visible:ring-2 focus-visible:ring-accent-glow';

export function IconButton(props: {
  label: string;
  onClick: () => void;
  pressed?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={props.label}
      aria-pressed={props.pressed}
      title={props.label}
      onClick={props.onClick}
      className={`grid size-7 shrink-0 place-items-center rounded-control transition-colors hover:bg-hover hover:text-fg ${ring} ${props.pressed === true ? 'bg-hover text-fg' : 'text-fg-muted'}`}
    >
      {props.children}
    </button>
  );
}

/** A plain text button for small, harmless actions. */
export function TextButton(props: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={props.onClick}
      className={`rounded-[4px] text-fg-muted underline decoration-line-strong underline-offset-2 hover:text-fg ${ring}`}
    >
      {props.children}
    </button>
  );
}
