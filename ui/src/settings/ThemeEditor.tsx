import { useEffect, useId, useRef, useState } from 'react';
import type { OwnTheme } from '../ipc';
import { hardToRead, isName, NAME_MAX, readColor } from '../themes/own';
import { Button, input } from '../workflows/ui';

type Part = 'background' | 'text' | 'accent';

const PARTS = [
  { part: 'background', label: 'Background', hint: 'Behind everything' },
  { part: 'text', label: 'Text', hint: 'What commands print' },
  { part: 'accent', label: 'Accent', hint: 'The prompt, the cursor and links' },
] as const satisfies readonly { part: Part; label: string; hint: string }[];

const HARD: Record<Part, string> = {
  background: 'Some text is hard to read on this shade.',
  text: 'Hard to read on this background.',
  accent: 'Hard to see on this background.',
};

/** Changes one theme. Every change shows and is saved at once, like all settings. */
export function ThemeEditor(props: {
  theme: OwnTheme;
  onChange: (theme: OwnTheme) => void;
  onRemove: () => void;
  onDone: () => void;
}) {
  const { theme, onChange, onRemove, onDone } = props;
  const [before] = useState(theme);
  // Counts undos, so that the fields forget what was typed.
  const [undone, setUndone] = useState(0);
  const [name, setName] = useState(theme.name);
  const [removing, setRemoving] = useState(false);
  const nameId = useId();
  const box = useRef<HTMLDivElement>(null);
  const hard = hardToRead(theme);
  const changed = (['name', 'background', 'text', 'accent'] as const).some(
    (key) => theme[key] !== before[key],
  );

  useEffect(() => {
    box.current?.scrollIntoView({ block: 'nearest' });
  }, []);

  return (
    <div
      ref={box}
      role="group"
      aria-label={`Edit ${theme.name}`}
      className="mt-3 rounded-tab border border-line px-4 pt-1 pb-3"
    >
      <div className="flex items-center justify-between gap-6 border-b border-line py-3">
        <label htmlFor={nameId}>Name</label>
        <div className="text-right">
          <input
            id={nameId}
            autoFocus
            value={name}
            spellCheck={false}
            autoComplete="off"
            aria-invalid={!isName(name)}
            onFocus={(e) => {
              e.target.select();
            }}
            onChange={(e) => {
              setName(e.target.value);
              if (isName(e.target.value)) onChange({ ...theme, name: e.target.value });
            }}
            className={`${input} w-56`}
          />
          {!isName(name) && (
            <p role="alert" className="mt-1 text-[12px] text-danger">
              A name of 1 to {NAME_MAX} plain characters
            </p>
          )}
        </div>
      </div>
      {PARTS.map(({ part, label, hint }) => {
        const better = hard.find((h) => h.color === part)?.better;
        return (
          <div key={part} className="border-b border-line py-3">
            <div className="flex items-center justify-between gap-6">
              <div>
                <div className="text-fg">{label}</div>
                <div className="mt-0.5 text-fg-faint">{hint}</div>
              </div>
              <ColorField
                key={undone}
                label={label}
                value={theme[part]}
                onChange={(color) => {
                  onChange({ ...theme, [part]: color });
                }}
              />
            </div>
            {better !== undefined && (
              <p role="status" className="mt-2 flex items-center justify-between gap-3 text-warn">
                {HARD[part]}
                <Button
                  onClick={() => {
                    onChange({ ...theme, [part]: better });
                  }}
                >
                  <span
                    aria-hidden
                    className="size-3 rounded-full border border-line-strong"
                    style={{ background: better }}
                  />
                  Use {better}
                </Button>
              </p>
            )}
          </div>
        );
      })}
      <p className="py-3 text-fg-faint">
        Lumen works out the rest from these three. Changes are saved as you make them.
      </p>
      <div className="flex items-center gap-2">
        <Button primary onClick={onDone}>
          Done
        </Button>
        <Button
          disabled={!changed}
          onClick={() => {
            onChange(before);
            setName(before.name);
            setUndone((n) => n + 1);
          }}
        >
          Undo changes
        </Button>
        <span className="flex-1" />
        {removing ? (
          <>
            <Button danger autoFocus onClick={onRemove}>
              Delete
            </Button>
            <Button
              onClick={() => {
                setRemoving(false);
              }}
            >
              Keep
            </Button>
          </>
        ) : (
          <Button
            onClick={() => {
              setRemoving(true);
            }}
          >
            Delete theme
          </Button>
        )}
      </div>
    </div>
  );
}

/** The system's colour picker, and the colour as text. */
function ColorField(props: { label: string; value: string; onChange: (color: string) => void }) {
  const { label, value, onChange } = props;
  // Half-typed text stays here until it is a colour.
  const [typed, setTyped] = useState<string | null>(null);
  const wrong = typed !== null && readColor(typed) === null;
  return (
    <div className="flex items-center gap-2">
      <input
        type="color"
        aria-label={`Pick ${label.toLowerCase()}`}
        value={value}
        onChange={(e) => {
          setTyped(null);
          onChange(e.target.value);
        }}
        className="h-8 w-12 rounded-control border border-line bg-chrome p-1 outline-none focus-visible:ring-2 focus-visible:ring-accent"
      />
      <input
        aria-label={`${label} as text`}
        aria-invalid={wrong}
        value={typed ?? value}
        spellCheck={false}
        autoComplete="off"
        onChange={(e) => {
          setTyped(e.target.value);
          const color = readColor(e.target.value);
          if (color) onChange(color);
        }}
        onBlur={() => {
          setTyped(null);
        }}
        className={`${input} w-24 font-mono text-[12px] ${wrong ? 'border-danger' : ''}`}
      />
    </div>
  );
}
