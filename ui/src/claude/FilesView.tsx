import { ArrowLeft, LoaderCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Block, Scope } from '../ipc/agent';
import { agentMarkdown } from '../ipc/agent';
import { errorMessage } from '../ipc';
import { Segmented } from '../settings/controls';
import { Button, Problem } from '../workflows/ui';
import { draftKey, useFiles, type Page } from './files';
import { HooksForm } from './HooksForm';
import { Blocks } from './Markdown';
import { TextButton } from './parts';
import { RulesForm } from './RulesForm';
import { ServersForm } from './ServersForm';
import { useAgent } from './store';

const PAGES: readonly { value: Page; label: string }[] = [
  { value: 'instructions', label: 'Instructions' },
  { value: 'permissions', label: 'Rules' },
  { value: 'hooks', label: 'Hooks' },
  { value: 'servers', label: 'Servers' },
];
const SCOPES: readonly { value: Scope; label: string }[] = [
  { value: 'project', label: 'This project' },
  { value: 'private', label: 'Only me, here' },
  { value: 'you', label: 'All my projects' },
];
const ABOUT: Record<Page, string> = {
  instructions: 'What Claude should know before it starts. It reads this in every session.',
  permissions: 'What Claude may do. “Never” wins over “ask”, and “ask” over “allow”.',
  hooks: 'Commands that Claude Code runs by itself at certain moments, with your rights.',
  servers:
    'MCP servers give Claude more tools. Add only ones you trust: they run with your rights.',
};
const WHOM: Record<Scope, string> = {
  project: 'For everyone who works on this project.',
  private: 'For you, in this project.',
  you: 'For you, in every project.',
};

/** Editors for the files that Claude Code reads: instructions, rules, hooks and servers. */
export function FilesView({ pane }: { pane: number }) {
  const { showChat } = useAgent();
  const { page, scope, file, before, busy, problem, open, undo } = useFiles();
  const draft = useFiles((s) => s.drafts[draftKey(s.page, s.scope)]);
  const [asText, setAsText] = useState(false);
  useEffect(() => {
    const { page, scope } = useFiles.getState();
    void open(pane, page, scope);
  }, [open, pane]);
  const go = (to: { page?: Page; scope?: Scope }): void => {
    void open(pane, to.page ?? page, to.scope ?? scope);
  };
  const json = page !== 'instructions';
  // Broken files and unsaved text can only be shown as text.
  const text = !json || (file?.editable === true && (asText || !!draft || file.form === null));
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pt-3 pb-4">
      <button
        type="button"
        onClick={showChat}
        className="-ml-1 flex items-center gap-1 self-start rounded-control px-1 text-fg-muted outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-accent-glow"
      >
        <ArrowLeft size={14} aria-hidden /> Back
      </button>
      <div className="mt-3 flex">
        <Segmented
          label="What to change"
          value={page}
          options={PAGES}
          onChange={(p) => {
            go({ page: p });
          }}
        />
      </div>
      <p className="mt-2 leading-relaxed text-fg-muted">{ABOUT[page]}</p>
      <div className="mt-3 flex">
        <Segmented
          label="For whom"
          value={scope}
          options={SCOPES}
          onChange={(s) => {
            go({ scope: s });
          }}
        />
      </div>
      <p className="mt-2 text-[12px] text-fg-muted">
        {WHOM[scope]}
        {file && <span className="block font-mono break-all">{file.path}</span>}
      </p>
      {!file && problem === null && (
        <p className="mt-4 flex items-center gap-2 text-fg-muted">
          <LoaderCircle size={14} className="animate-spin" aria-hidden /> Reading the file…
        </p>
      )}
      {file && (
        // Another file starts anew, also with what is hidden in it.
        <div key={`${page}/${scope}`} className="mt-3 flex min-h-0 flex-1 flex-col">
          {text ? (
            <TextEditor pane={pane} preview={!json} />
          ) : (
            file.form && (
              <fieldset disabled={busy} className="min-w-0">
                {page === 'permissions' && <RulesForm pane={pane} rules={file.form.rules} />}
                {page === 'hooks' && <HooksForm pane={pane} hooks={file.form.hooks} />}
                {page === 'servers' && (
                  <ServersForm
                    pane={pane}
                    servers={file.form.servers}
                    editable={file.editable}
                    keep={() => {
                      setAsText(true);
                    }}
                  />
                )}
              </fieldset>
            )
          )}
          {before !== null && !text && (
            <p role="status" className="mt-3 text-fg-muted">
              Saved. <TextButton onClick={() => void undo(pane)}>Undo</TextButton>
            </p>
          )}
          {json && file.editable && file.form !== null && !draft && (
            <p className="mt-3">
              <TextButton
                onClick={() => {
                  setAsText(!asText);
                }}
              >
                {asText ? 'Show the form' : 'Edit the whole file as text'}
              </TextButton>
            </p>
          )}
        </div>
      )}
      {file && file.problem !== null && !draft && <Problem>{file.problem}</Problem>}
      {problem !== null && <Problem>{problem}</Problem>}
      {problem !== null && !busy && !draft && (
        <p className="mt-2">
          <TextButton
            onClick={() => {
              go({});
            }}
          >
            Read the file again
          </TextButton>
        </p>
      )}
      <p className="mt-4 text-[12px] text-fg-muted">
        A session that is running may notice a change only when you start a new one.
      </p>
    </div>
  );
}

function TextEditor({ pane, preview }: { pane: number; preview: boolean }) {
  const { file, busy, write, save, discard } = useFiles();
  const draft = useFiles((s) => s.drafts[draftKey(s.page, s.scope)]);
  const [shown, setShown] = useState(false);
  const [look, setLook] = useState(false);
  if (!file) return null;
  const text = draft?.text ?? file.text ?? '';
  if (file.secret && !shown) {
    return (
      <div className="rounded-control border border-line bg-raised p-3">
        <p>This file has values in it that look secret.</p>
        <div className="mt-2 flex">
          <Button
            onClick={() => {
              setShown(true);
            }}
          >
            Show the text
          </Button>
        </div>
      </div>
    );
  }
  return (
    <>
      {preview && (
        <div className="mb-2 flex">
          <Segmented
            label="Show"
            value={look ? 'preview' : 'text'}
            options={[
              { value: 'text', label: 'Text' },
              { value: 'preview', label: 'Preview' },
            ]}
            onChange={(v) => {
              setLook(v === 'preview');
            }}
          />
        </div>
      )}
      {look ? (
        <Preview text={text} />
      ) : (
        <textarea
          aria-label="Text of the file"
          value={text}
          spellCheck={preview}
          placeholder={
            preview ? 'Use pnpm, not npm.\nRun the tests before you say it works.' : '{ }'
          }
          onChange={(e) => {
            write(e.target.value);
          }}
          className="min-h-64 flex-1 resize-none rounded-control border border-line bg-chrome px-3 py-2 font-mono text-[12px] leading-relaxed text-fg select-text outline-none placeholder:text-fg-faint focus-visible:ring-2 focus-visible:ring-accent-glow"
        />
      )}
      <div className="mt-3 flex items-center gap-2">
        <Button primary disabled={!draft || busy} onClick={() => void save(pane)}>
          Save
        </Button>
        {draft && (
          <Button disabled={busy} onClick={() => void discard(pane)}>
            Discard changes
          </Button>
        )}
        <span role="status" className="text-[12px] text-fg-muted">
          {draft ? 'Not saved yet' : file.stamp === null ? 'There is no such file yet' : ''}
        </span>
      </div>
    </>
  );
}

function Preview({ text }: { text: string }) {
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let gone = false;
    agentMarkdown(text).then(
      (read) => {
        if (!gone) setBlocks(read);
      },
      (err: unknown) => {
        if (!gone) setProblem(errorMessage(err));
      },
    );
    return () => {
      gone = true;
    };
  }, [text]);
  if (problem !== null) return <Problem>{problem}</Problem>;
  return (
    <div
      role="region"
      aria-label="Preview"
      className="min-h-64 flex-1 rounded-control border border-line px-3 py-1 select-text"
    >
      {blocks.length === 0 ? (
        <p className="my-1.5 text-fg-muted">Nothing to show yet.</p>
      ) : (
        <Blocks blocks={blocks} />
      )}
    </div>
  );
}
