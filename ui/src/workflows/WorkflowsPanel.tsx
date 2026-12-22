import { ArrowLeft, Copy, FileDown, ListChecks, Pencil, Play, Plus, Trash2 } from 'lucide-react';
import { Dialog } from 'radix-ui';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { errorMessage } from '../ipc';
import {
  deleteWorkflow,
  exportWorkflow,
  fillWorkflow,
  importWorkflow,
  saveWorkflow,
  type CommandPart,
  type SavedWorkflow,
  type WorkflowDoc,
} from '../ipc/workflows';
import { newWorkflow, useWorkflows, type WorkflowView } from '../store/workflows';
import { focusedSession } from '../terminal/focused';
import { WorkflowEditor } from './WorkflowEditor';
import { startRun, target } from './start';
import { Button, Field, input, Problem } from './ui';

const show = (view: WorkflowView | null) => {
  useWorkflows.getState().show(view);
};

const TITLES = {
  list: 'Workflows',
  import: 'Import a workflow',
  edit: 'Edit workflow',
  run: 'Run workflow',
};

/** Saved commands with blanks: list, write, import, fill in, look at, run. */
export function WorkflowsPanel() {
  const view = useWorkflows((s) => s.view);
  const open = view !== null;
  useEffect(() => {
    if (open) void useWorkflows.getState().load();
  }, [open]);

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) show(null);
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/40 data-[state=open]:animate-[fade-in_120ms_ease-out]" />
        <Dialog.Content
          aria-describedby={undefined}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            focusedSession()?.focus();
          }}
          className="fixed top-[9vh] left-1/2 z-40 flex max-h-[82vh] w-[min(640px,calc(100vw-32px))] -translate-x-1/2 flex-col overflow-hidden rounded-panel border border-line-strong bg-canvas text-ui text-fg shadow-2xl outline-none data-[state=open]:animate-[pop-in_160ms_var(--ease-snappy)]"
        >
          <header className="flex items-center gap-2 border-b border-line px-4 py-3">
            {view && view.kind !== 'list' ? (
              <button
                type="button"
                aria-label="All workflows"
                title="All workflows"
                onClick={() => {
                  show({ kind: 'list' });
                }}
                className="-ml-1 rounded-control p-1 text-fg-muted transition-colors hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-accent-glow focus-visible:outline-none"
              >
                <ArrowLeft size={15} aria-hidden />
              </button>
            ) : (
              <ListChecks size={15} className="text-fg-muted" aria-hidden />
            )}
            <Dialog.Title className="flex-1 text-[13.5px] font-semibold">
              {view === null
                ? ''
                : view.kind === 'edit' && view.id === null
                  ? 'New workflow'
                  : TITLES[view.kind]}
            </Dialog.Title>
            {view?.kind === 'list' && (
              <>
                <Button
                  onClick={() => {
                    show({ kind: 'import' });
                  }}
                >
                  <FileDown size={13} aria-hidden /> Import
                </Button>
                <Button
                  primary
                  onClick={() => {
                    show(newWorkflow());
                  }}
                >
                  <Plus size={13} aria-hidden /> New
                </Button>
              </>
            )}
          </header>
          {view?.kind === 'list' && <List />}
          {view?.kind === 'import' && <Import />}
          {view?.kind === 'edit' && (
            <WorkflowEditor
              start={view.workflow}
              onSave={async (workflow) => {
                const id = await saveWorkflow(view.id, workflow);
                await useWorkflows.getState().load();
                show({ kind: 'run', id, workflow });
              }}
            />
          )}
          {view?.kind === 'run' && (
            <Run key={String(view.id)} id={view.id} workflow={view.workflow} />
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function List() {
  const saved = useWorkflows((s) => s.saved);
  const loaded = useWorkflows((s) => s.loaded);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<number | null>(null);
  const [removing, setRemoving] = useState<number | null>(null);

  const copy = ({ id, workflow }: SavedWorkflow) => {
    exportWorkflow(workflow)
      .then((yaml) => navigator.clipboard.writeText(yaml))
      .then(() => {
        setCopied(id);
      })
      .catch((err: unknown) => {
        setError(errorMessage(err));
      });
  };
  const remove = (id: number) => {
    deleteWorkflow(id)
      .then(() => useWorkflows.getState().load())
      .catch((err: unknown) => {
        setError(errorMessage(err));
      });
  };

  if (loaded && saved.length === 0) {
    return (
      <div className="px-10 py-12 text-center">
        <p className="text-[14px] font-medium">Commands you run together, saved</p>
        <p className="mx-auto mt-1.5 max-w-sm text-fg-muted">
          Write the steps once, leave blanks like <code className="font-mono">{'{{branch}}'}</code>{' '}
          for what changes, and run them in order. Any finished command can start one: hover it and
          choose “Save as workflow”.
        </p>
      </div>
    );
  }
  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-2">
      {error !== null && <Problem>{error}</Problem>}
      <ul>
        {saved.map((item) => {
          const { id, workflow } = item;
          return (
            <li
              key={id}
              className="group flex items-center gap-1 rounded-control pr-2 transition-colors focus-within:bg-hover hover:bg-hover"
            >
              <button
                type="button"
                onClick={() => {
                  show({ kind: 'run', id, workflow });
                }}
                className="min-w-0 flex-1 rounded-control px-3 py-2 text-left focus-visible:ring-2 focus-visible:ring-accent-glow focus-visible:outline-none"
              >
                <span className="block truncate font-medium">{workflow.name}</span>
                <span className="block truncate text-[12px] text-fg-muted">
                  {workflow.description ||
                    `${String(workflow.steps.length)} step${workflow.steps.length === 1 ? '' : 's'}: ${workflow.steps[0]?.command ?? ''}`}
                </span>
              </button>
              {removing === id ? (
                <>
                  <Button
                    danger
                    onClick={() => {
                      remove(id);
                    }}
                  >
                    Delete
                  </Button>
                  <Button
                    onClick={() => {
                      setRemoving(null);
                    }}
                  >
                    Keep
                  </Button>
                </>
              ) : (
                <>
                  <Icon
                    label={`Edit ${workflow.name}`}
                    onClick={() => {
                      show({ kind: 'edit', id, workflow });
                    }}
                  >
                    <Pencil size={13} aria-hidden />
                  </Icon>
                  <Icon
                    label={copied === id ? 'Copied' : `Copy ${workflow.name} as YAML to share`}
                    onClick={() => {
                      copy(item);
                    }}
                  >
                    <Copy size={13} className={copied === id ? 'text-accent' : ''} aria-hidden />
                  </Icon>
                  <Icon
                    label={`Delete ${workflow.name}`}
                    onClick={() => {
                      setRemoving(id);
                    }}
                  >
                    <Trash2 size={13} aria-hidden />
                  </Icon>
                </>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Icon(props: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={props.label}
      title={props.label}
      onClick={props.onClick}
      className="flex size-7 items-center justify-center rounded-control text-fg-faint transition-colors hover:bg-raised hover:text-fg focus-visible:ring-2 focus-visible:ring-accent-glow focus-visible:outline-none"
    >
      {props.children}
    </button>
  );
}

function Import() {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const read = (yaml: string) => {
    importWorkflow(yaml)
      .then((workflow) => {
        show({ kind: 'run', id: null, workflow });
      })
      .catch((err: unknown) => {
        setError(errorMessage(err));
      });
  };
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
      <p className="mb-2 text-fg-muted">
        Paste a workflow’s YAML or choose a file. You see its commands first; nothing runs until you
        say so.
      </p>
      <textarea
        aria-label="Workflow YAML"
        autoFocus
        rows={12}
        spellCheck={false}
        value={text}
        placeholder={'name: Release\nparams:\n  - name: tag\nsteps:\n  - command: git tag {{tag}}'}
        onChange={(e) => {
          setText(e.target.value);
          setError(null);
        }}
        className={`${input} w-full resize-none font-mono text-[12px] leading-relaxed`}
      />
      {error !== null && <Problem>{error}</Problem>}
      <input
        ref={file}
        type="file"
        accept=".yaml,.yml,text/yaml"
        className="hidden"
        aria-label="Workflow file"
        onChange={(e) => {
          const chosen = e.target.files?.[0];
          e.target.value = '';
          if (!chosen) return;
          if (chosen.size > 256 * 1024) {
            setError('This file is too large to be a workflow.');
            return;
          }
          void chosen.text().then((yaml) => {
            setText(yaml);
            read(yaml);
          });
        }}
      />
      <div className="mt-3 flex justify-end gap-2">
        <Button onClick={() => file.current?.click()}>Choose a file…</Button>
        <Button
          primary
          disabled={text.trim() === ''}
          onClick={() => {
            read(text);
          }}
        >
          Look at it
        </Button>
      </div>
    </div>
  );
}

function Run({ id, workflow }: { id: number | null; workflow: WorkflowDoc }) {
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(workflow.params.map((p) => [p.name, p.default])),
  );
  const [steps, setSteps] = useState<CommandPart[][] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [where] = useState(target);

  useEffect(() => {
    let stale = false;
    fillWorkflow(where?.pty ?? null, workflow, values)
      .then((filled) => {
        if (stale) return;
        setSteps(filled);
        setError(null);
      })
      .catch((err: unknown) => {
        if (stale) return;
        setSteps(null);
        setError(errorMessage(err));
      });
    return () => {
      stale = true;
    };
  }, [workflow, values, where]);

  const run = () => {
    if (!steps) return;
    const problem = startRun(
      workflow.name,
      steps.map((parts) => parts.map((p) => p.text).join('')),
    );
    if (problem === null) show(null);
    else setError(problem);
  };
  const save = () => {
    saveWorkflow(null, workflow)
      .then(async (saved) => {
        await useWorkflows.getState().load();
        show({ kind: 'run', id: saved, workflow });
      })
      .catch((err: unknown) => {
        setError(errorMessage(err));
      });
  };
  const blocked = where === null ? 'Open a tab first.' : where.problem;
  const raw = steps?.some((parts) => parts.some((p) => p.kind === 'raw' && p.text !== ''));

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        run();
      }}
    >
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        <h3 className="text-[15px] font-semibold">{workflow.name}</h3>
        {workflow.description && (
          <p className="mt-0.5 whitespace-pre-line text-fg-muted">{workflow.description}</p>
        )}
        {workflow.params.length > 0 && (
          <div className="mt-3 flex flex-col gap-2.5">
            {workflow.params.map((p, i) => (
              <Field
                key={p.name}
                label={p.name}
                hint={p.raw ? `${p.description} Used as typed, not quoted.`.trim() : p.description}
              >
                <input
                  autoFocus={i === 0}
                  value={values[p.name] ?? ''}
                  spellCheck={false}
                  autoComplete="off"
                  onChange={(e) => {
                    setValues({ ...values, [p.name]: e.target.value });
                  }}
                  className={`${input} w-full font-mono text-[12.5px]`}
                />
              </Field>
            ))}
          </div>
        )}
        <h4 className="mt-4 mb-1.5 text-[11px] font-semibold tracking-wider text-fg-faint uppercase">
          What will run
        </h4>
        <ol className="overflow-hidden rounded-tab border border-line bg-chrome">
          {workflow.steps.map((step, i) => (
            <li key={i} className="flex gap-3 border-b border-line px-3 py-2 last:border-b-0">
              <span className="w-4 shrink-0 text-right text-[11px] leading-5 text-fg-faint tabular-nums">
                {i + 1}
              </span>
              <div className="min-w-0 flex-1">
                <code className="block font-mono text-[12.5px] leading-5 break-words whitespace-pre-wrap select-text">
                  {steps?.[i]?.map((part, k) => (
                    <span
                      key={k}
                      className={
                        part.kind === 'raw'
                          ? 'rounded-[3px] bg-warn-soft text-warn'
                          : part.kind === 'value'
                            ? 'text-accent'
                            : ''
                      }
                    >
                      {part.text}
                    </span>
                  )) ?? <span className="text-fg-muted">{step.command}</span>}
                </code>
                {step.description && (
                  <p className="mt-0.5 text-[12px] text-fg-muted">{step.description}</p>
                )}
              </div>
            </li>
          ))}
        </ol>
        {raw === true && (
          <p className="mt-2 text-[12px] text-warn">
            Highlighted values aren’t quoted, so the shell acts on anything in them.
          </p>
        )}
        {error !== null && <Problem>{error}</Problem>}
      </div>
      <footer className="flex items-center gap-2 border-t border-line px-4 py-2.5">
        <p className="min-w-0 flex-1 text-[12px] text-fg-muted">
          {blocked ??
            (workflow.steps.length > 1
              ? 'Each step waits for the one before it and stops if it fails.'
              : 'Runs in the focused pane.')}
        </p>
        {id === null && <Button onClick={save}>Save</Button>}
        <Button
          primary
          submit
          // A new import is looked at first: Enter shouldn't run it.
          autoFocus={id !== null && workflow.params.length === 0}
          disabled={blocked !== null}
        >
          <Play size={12} aria-hidden /> Run
        </Button>
      </footer>
    </form>
  );
}
