import { ChevronRight, Search, X } from 'lucide-react';
import { Dialog } from 'radix-ui';
import { useEffect, useId, useRef, useState } from 'react';
import {
  builderForm,
  builderLine,
  type BuilderChoice,
  type BuilderField,
  type BuilderForm,
} from '../ipc/learn';
import { focusedSession } from '../terminal/focused';
import { Button, input, Problem } from '../workflows/ui';
import { chosenFlags, filledFrom, matching, missing, useBuilder, type Filled } from './builder';
import { NOT_INSERTED, type Explained } from './explain';
import { Prose } from './Prose';

/** Builds a command from a form of its flags and arguments. It is only put at the prompt. */
export function CommandBuilder() {
  const open = useBuilder((s) => s.open);
  const close = () => {
    useBuilder.setState({ open: null });
  };
  return (
    <Dialog.Root
      open={open !== null}
      onOpenChange={(on) => {
        if (!on) close();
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
          className="fixed top-[9vh] left-1/2 z-40 flex max-h-[82vh] w-[min(680px,calc(100vw-32px))] -translate-x-1/2 flex-col overflow-hidden rounded-panel border border-line-strong bg-canvas text-ui text-fg shadow-2xl outline-none data-[state=open]:animate-[pop-in_160ms_var(--ease-snappy)]"
        >
          <header className="flex items-center justify-between border-b border-line px-4 py-3">
            <Dialog.Title className="text-[14px] font-semibold">Command builder</Dialog.Title>
            <Dialog.Close
              aria-label="Close"
              className="rounded-control p-1 text-fg-faint outline-none hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-accent-glow"
            >
              <X size={15} aria-hidden />
            </Dialog.Close>
          </header>
          {open && (
            <Builder key={`${String(open.pane)} ${open.command}`} of={open} onDone={close} />
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Builder({ of, onDone }: { of: Explained; onDone: () => void }) {
  const [command, setCommand] = useState(of.command.trim());
  /** `null`: no data on this command. */
  const [form, setForm] = useState<BuilderForm | null>();
  useEffect(() => {
    if (command === '') return;
    let gone = false;
    void builderForm(of.pane, command)
      .catch(() => null)
      .then((f) => {
        if (!gone) setForm(f);
      });
    return () => {
      gone = true;
    };
  }, [of.pane, command]);

  if (command === '' || form === null) {
    return (
      <Program
        unknown={command}
        onPick={(program) => {
          setForm(undefined);
          setCommand(program);
        }}
      />
    );
  }
  if (!form) return null;
  return (
    <Fill
      key={form.words.join(' ')}
      pane={of.pane}
      form={form}
      onWords={(words) => {
        setCommand(words === null ? '' : form.prefix + words.join(' '));
      }}
      onDone={onDone}
    />
  );
}

function Program({ unknown, onPick }: { unknown: string; onPick: (program: string) => void }) {
  const [name, setName] = useState('');
  return (
    <form
      className="px-4 pt-3 pb-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) onPick(name.trim());
      }}
    >
      {unknown && (
        <Problem>
          Lumen has no list of options for <Prose text={`\`${unknown.split(/\s/)[0] ?? ''}\``} />.
        </Problem>
      )}
      <label className="mt-2 block">
        <span className="mb-1 block font-medium">Which program?</span>
        <span className="flex gap-2">
          <input
            autoFocus
            value={name}
            onChange={(e) => {
              setName(e.target.value);
            }}
            placeholder="git, tar, docker…"
            spellCheck={false}
            autoComplete="off"
            className={`${input} min-w-0 flex-1 font-mono text-[12.5px]`}
          />
          <Button primary submit disabled={name.trim() === ''}>
            Continue
          </Button>
        </span>
      </label>
    </form>
  );
}

function Fill({
  pane,
  form,
  onWords,
  onDone,
}: {
  pane: number;
  form: BuilderForm;
  /** Goes to another subcommand, or back to the start. */
  onWords: (words: string[] | null) => void;
  onDone: () => void;
}) {
  const [filled, setFilled] = useState<Filled>(() => filledFrom(form));
  const [query, setQuery] = useState('');
  const [refused, setRefused] = useState(false);
  /** `null`: a value can't be written into a command. */
  const [line, setLine] = useState<string | null>('');
  const asked = useRef(0);
  useEffect(() => {
    const turn = ++asked.current;
    void builderLine(pane, form.words, chosenFlags(filled), [...filled.args])
      .catch(() => null)
      .then((made) => {
        if (asked.current === turn) setLine(made);
      });
  }, [pane, form, filled]);

  const setFlag = (name: string, value: string | null) => {
    const flags = Object.entries(filled.flags).filter(([other]) => other !== name);
    if (value !== null) flags.push([name, value]);
    setFilled({ ...filled, flags: Object.fromEntries(flags) });
  };
  const lacking = missing(form, filled);
  const subcommands = matching(form.subcommands, query);
  const flags = matching(form.flags, query);
  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        if (line === null || lacking.length > 0) return;
        if (focusedSession()?.insertCommand(form.prefix + line) === true) onDone();
        else setRefused(true);
      }}
    >
      <div className="flex items-center gap-1 px-4 pt-3 font-mono text-[12.5px]">
        {form.words.map((word, i) => (
          <span key={i} className="flex items-center gap-1">
            {i > 0 && <ChevronRight size={12} aria-hidden className="text-fg-faint" />}
            <button
              type="button"
              title={i === 0 ? 'Choose another program' : `Back to ${word}`}
              onClick={() => {
                onWords(i === 0 && form.words.length === 1 ? null : form.words.slice(0, i + 1));
              }}
              className="rounded-control px-1.5 py-0.5 text-accent outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent-glow"
            >
              {word}
            </button>
          </span>
        ))}
        <label className="ml-auto flex items-center gap-1.5 text-fg-faint">
          <Search size={13} aria-hidden />
          <input
            autoFocus
            aria-label="Filter options"
            placeholder="Filter"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
            }}
            spellCheck={false}
            className={`${input} w-40 font-ui text-ui`}
          />
        </label>
      </div>
      {!form.whole && (
        <p className="px-4 pt-2 text-fg-muted">
          Part of what you typed doesn’t fit in a form, so this starts empty and replaces it.
        </p>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-2">
        {subcommands.length > 0 && (
          <Group title="Subcommands">
            {subcommands.map((c) => (
              <li key={c.names[0]}>
                <button
                  type="button"
                  onClick={() => {
                    onWords([...form.words, c.names[0] ?? '']);
                  }}
                  className="grid w-full grid-cols-[180px_1fr_auto] items-center gap-3 rounded-control px-2 py-1 text-left outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent-glow"
                >
                  <Names of={c} />
                  <About of={c} />
                  <ChevronRight size={13} aria-hidden className="text-fg-faint" />
                </button>
              </li>
            ))}
          </Group>
        )}
        {flags.length > 0 && (
          <Group title="Options">
            {flags.map((c) => {
              const name = c.names[0] ?? '';
              const value = filled.flags[name];
              return (
                <li key={name} className="rounded-control px-2 py-1 hover:bg-hover/50">
                  <label className="grid grid-cols-[14px_152px_1fr] items-center gap-3">
                    <input
                      type="checkbox"
                      checked={value !== undefined}
                      onChange={(e) => {
                        setFlag(name, e.target.checked ? '' : null);
                      }}
                      className="size-3.5 accent-(--color-accent) outline-none focus-visible:ring-2 focus-visible:ring-accent-glow"
                    />
                    <Names of={c} />
                    <About of={c} />
                  </label>
                  {c.value && value !== undefined && (
                    <div className="py-1 pl-[26px]">
                      <Value
                        label={`Value for ${name}`}
                        field={c.value}
                        value={value}
                        onChange={(v) => {
                          setFlag(name, v);
                        }}
                      />
                    </div>
                  )}
                </li>
              );
            })}
          </Group>
        )}
        {subcommands.length + flags.length === 0 && query !== '' && (
          <p className="py-3 text-fg-muted">Nothing matches “{query}”.</p>
        )}
        {form.argument && query === '' && (
          <Group
            title={form.argument.files || form.argument.folders ? 'Files and folders' : 'Arguments'}
          >
            {/* One empty field at the end, so there is always room for the next. */}
            {[...filled.args, ''].map((arg, i) => (
              <li key={i} className="px-2 py-1">
                <Value
                  label={`Argument ${String(i + 1)}`}
                  field={form.argument ?? EMPTY}
                  value={arg}
                  onChange={(v) => {
                    const args = [...filled.args];
                    args[i] = v;
                    while (args.at(-1) === '') args.pop();
                    setFilled({ ...filled, args });
                  }}
                />
              </li>
            ))}
          </Group>
        )}
      </div>
      <footer className="border-t border-line px-4 py-3">
        <output
          aria-label="Command"
          className="block max-h-24 overflow-auto rounded-tab border border-line bg-chrome px-3 py-2 font-mono text-[12.5px] leading-relaxed break-all whitespace-pre-wrap select-text"
        >
          {line === null ? (
            <span className="text-danger">One of the values can’t be written in a command.</span>
          ) : (
            form.prefix + line
          )}
        </output>
        {refused && <Problem>{NOT_INSERTED}</Problem>}
        <div className="mt-2.5 flex items-center justify-between gap-4">
          <span className="text-[12px] text-fg-faint">
            {lacking.length > 0
              ? `Still needs a value: ${lacking.join(', ')}`
              : 'Values are used exactly as written: * and $ mean nothing special here.'}
          </span>
          <Button primary submit disabled={line === null || lacking.length > 0}>
            Insert
          </Button>
        </div>
      </footer>
    </form>
  );
}

const EMPTY: BuilderField = { required: false, files: false, folders: false, choices: [] };

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mb-3">
      <h3 className="px-2 pb-0.5 text-[11px] font-semibold tracking-wider text-fg-faint uppercase">
        {title}
      </h3>
      <ul aria-label={title}>{children}</ul>
    </section>
  );
}

const Names = ({ of }: { of: BuilderChoice }) => (
  <span className="truncate font-mono text-[12px]" title={of.names.join(', ')}>
    {of.names.join(', ')}
  </span>
);

const About = ({ of }: { of: BuilderChoice }) => (
  <span className="truncate text-fg-muted" title={of.about}>
    {of.about}
  </span>
);

/** A text field; known values are offered as a list but others can be typed. */
function Value(props: {
  label: string;
  field: BuilderField;
  value: string;
  onChange: (value: string) => void;
}) {
  const { files, folders, choices, required } = props.field;
  const list = useId();
  const what = files ? 'File' : folders ? 'Folder' : 'Value';
  return (
    <>
      <input
        aria-label={props.label}
        value={props.value}
        placeholder={required ? what : `${what} (optional)`}
        list={choices.length > 0 ? list : undefined}
        spellCheck={false}
        autoComplete="off"
        onChange={(e) => {
          props.onChange(e.target.value);
        }}
        className={`${input} w-full font-mono text-[12px]`}
      />
      {choices.length > 0 && (
        <datalist id={list}>
          {choices.map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
      )}
    </>
  );
}
