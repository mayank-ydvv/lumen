import { ArrowUp, Plus, Trash2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { errorMessage } from '../ipc';
import type { WorkflowDoc, WorkflowParam, WorkflowStep } from '../ipc/workflows';
import { undeclared } from './slots';
import { Button, Field, input, Problem } from './ui';

/** Writes or changes a workflow. The core checks it on save. */
export function WorkflowEditor(props: {
  start: WorkflowDoc;
  onSave: (workflow: WorkflowDoc) => Promise<void>;
}) {
  const [draft, setDraft] = useState(props.start);
  const [error, setError] = useState<string | null>(null);
  const change = (part: Partial<WorkflowDoc>) => {
    setDraft({ ...draft, ...part });
    setError(null);
  };
  const setStep = (i: number, part: Partial<WorkflowStep>) => {
    change({ steps: draft.steps.map((s, k) => (k === i ? { ...s, ...part } : s)) });
  };
  const setParam = (i: number, part: Partial<WorkflowParam>) => {
    change({ params: draft.params.map((p, k) => (k === i ? { ...p, ...part } : p)) });
  };
  const missing = undeclared(draft);

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        props.onSave(draft).catch((err: unknown) => {
          setError(errorMessage(err));
        });
      }}
    >
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        <div className="flex flex-col gap-2.5">
          <Field label="Name">
            <input
              autoFocus
              value={draft.name}
              placeholder="Release a version"
              onChange={(e) => {
                change({ name: e.target.value });
              }}
              className={`${input} w-full`}
            />
          </Field>
          <Field label="Description" hint="Optional">
            <input
              value={draft.description}
              onChange={(e) => {
                change({ description: e.target.value });
              }}
              className={`${input} w-full`}
            />
          </Field>
        </div>

        <Heading>Steps</Heading>
        <p className="mb-2 text-[12px] text-fg-muted">
          Write <code className="font-mono text-fg">{'{{name}}'}</code> where something changes from
          run to run. Lumen quotes what you fill in, so don’t put quotes around it.
        </p>
        <ol className="flex flex-col gap-2">
          {draft.steps.map((step, i) => (
            <li key={i} className="flex gap-2 rounded-tab border border-line bg-chrome/50 p-2">
              <span className="w-4 pt-1.5 text-right text-[11px] text-fg-faint tabular-nums">
                {i + 1}
              </span>
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <textarea
                  aria-label={`Command of step ${String(i + 1)}`}
                  rows={Math.min(8, step.command.split('\n').length)}
                  spellCheck={false}
                  value={step.command}
                  placeholder="git tag {{version}}"
                  onChange={(e) => {
                    setStep(i, { command: e.target.value });
                  }}
                  className={`${input} w-full resize-none font-mono text-[12.5px]`}
                />
                <input
                  aria-label={`Description of step ${String(i + 1)}`}
                  value={step.description}
                  placeholder="What it does (optional)"
                  onChange={(e) => {
                    setStep(i, { description: e.target.value });
                  }}
                  className={`${input} w-full py-1 text-[12px]`}
                />
              </div>
              <div className="flex flex-col">
                <Icon
                  label={`Move step ${String(i + 1)} up`}
                  disabled={i === 0}
                  onClick={() => {
                    const steps = [...draft.steps];
                    steps.splice(i - 1, 0, ...steps.splice(i, 1));
                    change({ steps });
                  }}
                >
                  <ArrowUp size={13} aria-hidden />
                </Icon>
                <Icon
                  label={`Remove step ${String(i + 1)}`}
                  disabled={draft.steps.length === 1}
                  onClick={() => {
                    change({ steps: draft.steps.filter((_, k) => k !== i) });
                  }}
                >
                  <Trash2 size={13} aria-hidden />
                </Icon>
              </div>
            </li>
          ))}
        </ol>
        <div className="mt-2 flex">
          <Button
            onClick={() => {
              change({ steps: [...draft.steps, { command: '', description: '' }] });
            }}
          >
            <Plus size={13} aria-hidden /> Add step
          </Button>
        </div>

        {(draft.params.length > 0 || missing.length > 0) && <Heading>Blanks</Heading>}
        <ul className="flex flex-col gap-2">
          {draft.params.map((p, i) => (
            <li key={p.name} className="rounded-tab border border-line bg-chrome/50 p-2 pl-3">
              <div className="flex items-center gap-2">
                <code className="min-w-0 flex-1 truncate font-mono text-[12.5px] text-accent">
                  {`{{${p.name}}}`}
                </code>
                <label className="flex items-center gap-1.5 text-[12px] text-fg-muted">
                  <input
                    type="checkbox"
                    checked={p.raw}
                    onChange={(e) => {
                      setParam(i, { raw: e.target.checked });
                    }}
                    className="accent-(--color-accent)"
                  />
                  Don’t quote it (for several flags or arguments)
                </label>
                <Icon
                  label={`Remove the blank ${p.name}`}
                  onClick={() => {
                    change({ params: draft.params.filter((_, k) => k !== i) });
                  }}
                >
                  <Trash2 size={13} aria-hidden />
                </Icon>
              </div>
              <div className="mt-1.5 flex gap-2">
                <input
                  aria-label={`What to enter for ${p.name}`}
                  value={p.description}
                  placeholder="What to enter (optional)"
                  onChange={(e) => {
                    setParam(i, { description: e.target.value });
                  }}
                  className={`${input} min-w-0 flex-1 py-1 text-[12px]`}
                />
                <input
                  aria-label={`Filled in at first for ${p.name}`}
                  value={p.default}
                  spellCheck={false}
                  placeholder="Filled in at first (optional)"
                  onChange={(e) => {
                    setParam(i, { default: e.target.value });
                  }}
                  className={`${input} min-w-0 flex-1 py-1 font-mono text-[12px]`}
                />
              </div>
            </li>
          ))}
        </ul>
        {missing.length > 0 && (
          <div className="mt-2 flex flex-wrap items-center gap-2 text-[12px] text-fg-muted">
            Used in the steps:
            {missing.map((name) => (
              <Button
                key={name}
                onClick={() => {
                  const param = { name, default: '', description: '', raw: false };
                  change({ params: [...draft.params, param] });
                }}
              >
                <Plus size={12} aria-hidden /> Ask for {name}
              </Button>
            ))}
          </div>
        )}
        {error !== null && <Problem>{error}</Problem>}
      </div>
      <footer className="flex items-center gap-2 border-t border-line px-4 py-2.5">
        <p className="flex-1 text-[12px] text-fg-muted">Workflows stay on this computer.</p>
        <Button primary submit>
          Save
        </Button>
      </footer>
    </form>
  );
}

function Heading({ children }: { children: ReactNode }) {
  return (
    <h4 className="mt-4 mb-1.5 text-[11px] font-semibold tracking-wider text-fg-faint uppercase">
      {children}
    </h4>
  );
}

function Icon(props: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={props.label}
      title={props.label}
      disabled={props.disabled}
      onClick={props.onClick}
      className="flex size-7 items-center justify-center rounded-control text-fg-faint transition-colors hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-accent-glow focus-visible:outline-none disabled:opacity-30"
    >
      {props.children}
    </button>
  );
}
