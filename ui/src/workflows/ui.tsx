import type { ReactNode } from 'react';

export const input =
  'rounded-control border border-line bg-chrome px-2.5 py-1.5 text-fg select-text outline-none placeholder:text-fg-faint hover:border-line-strong focus-visible:ring-2 focus-visible:ring-accent-glow';

export function Button(props: {
  primary?: boolean;
  danger?: boolean;
  submit?: boolean;
  autoFocus?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  children: ReactNode;
}) {
  const look =
    props.primary === true
      ? 'bg-accent text-canvas hover:opacity-90'
      : props.danger === true
        ? 'bg-danger/15 text-danger hover:bg-danger/25'
        : 'border border-line text-fg-muted hover:bg-hover hover:text-fg';
  return (
    <button
      type={props.submit === true ? 'submit' : 'button'}
      disabled={props.disabled}
      autoFocus={props.autoFocus}
      onClick={props.onClick}
      className={`flex shrink-0 items-center gap-1.5 rounded-control px-2.5 py-1 font-medium transition-colors focus-visible:ring-2 focus-visible:ring-accent-glow focus-visible:outline-none disabled:opacity-40 ${look}`}
    >
      {props.children}
    </button>
  );
}

/** A labelled input with a hint under its label. */
export function Field(props: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 flex items-baseline gap-2">
        <span className="font-medium">{props.label}</span>
        {props.hint !== undefined && props.hint !== '' && (
          <span className="text-[12px] text-fg-muted">{props.hint}</span>
        )}
      </span>
      {props.children}
    </label>
  );
}

export function Problem({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="mt-2 rounded-control bg-danger/10 px-3 py-2 text-danger">
      {children}
    </p>
  );
}
