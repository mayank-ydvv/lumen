import { Eye, EyeOff, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { Pair } from '../ipc/agent';
import { input } from '../workflows/ui';
import { IconButton, TextButton } from './parts';

/** Something that may be secret, hidden until it is clicked. */
export function Hidden({ secret, children }: { secret: boolean; children: ReactNode }) {
  const [shown, setShown] = useState(false);
  if (!secret || shown) return children;
  return (
    <span className="text-[12px] text-fg-muted">
      Looks secret.{' '}
      <TextButton
        onClick={() => {
          setShown(true);
        }}
      >
        Show it
      </TextButton>
    </span>
  );
}

/** Names with values. The values are hidden: they are often keys. */
export function Pairs(props: {
  label: string;
  add: string;
  pairs: readonly Pair[];
  onChange: (pairs: Pair[]) => void;
}) {
  const { label, add, pairs, onChange } = props;
  const [shown, setShown] = useState<ReadonlySet<number>>(new Set());
  const change = (at: number, to: Partial<Pair>): void => {
    onChange(pairs.map((p, i) => (i === at ? { ...p, ...to } : p)));
  };
  return (
    <div role="group" aria-label={label}>
      <p className="mb-1 font-medium">{label}</p>
      {pairs.map((p, i) => (
        <div key={i} className="mb-1.5 flex items-center gap-1.5">
          <input
            aria-label={`Name ${String(i + 1)}`}
            value={p.name}
            spellCheck={false}
            onChange={(e) => {
              change(i, { name: e.target.value });
            }}
            className={`${input} w-2/5 font-mono text-[12px]`}
          />
          <input
            aria-label={`Value ${String(i + 1)}`}
            type={shown.has(i) ? 'text' : 'password'}
            autoComplete="off"
            value={p.value}
            spellCheck={false}
            onChange={(e) => {
              change(i, { value: e.target.value });
            }}
            className={`${input} min-w-0 flex-1 font-mono text-[12px]`}
          />
          <IconButton
            label={shown.has(i) ? `Hide value ${String(i + 1)}` : `Show value ${String(i + 1)}`}
            onClick={() => {
              const next = new Set(shown);
              if (!next.delete(i)) next.add(i);
              setShown(next);
            }}
          >
            {shown.has(i) ? <EyeOff size={13} aria-hidden /> : <Eye size={13} aria-hidden />}
          </IconButton>
          <IconButton
            label={`Remove ${p.name === '' ? 'this row' : p.name}`}
            onClick={() => {
              // The rows below move up, so none may stay visible by accident.
              setShown(new Set());
              onChange(pairs.filter((_, at) => at !== i));
            }}
          >
            <X size={13} aria-hidden />
          </IconButton>
        </div>
      ))}
      <TextButton
        onClick={() => {
          onChange([...pairs, { name: '', value: '' }]);
        }}
      >
        {add}
      </TextButton>
    </div>
  );
}
