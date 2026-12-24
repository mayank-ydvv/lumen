import { useEffect, useState } from 'react';
import { errorMessage } from '../ipc';
import {
  aiKeyRemove,
  aiKeyStatus,
  aiModels,
  aiOllamaModels,
  type AiKeyStatus,
  type AiProvider,
} from '../ipc/ai';
import { flushSettings, useSettings } from '../store/settings';
import { Button, Problem } from '../workflows/ui';
import { GetKey, PasteKey } from './ApiKey';
import { COMPANIES, COMPANY_OPTIONS, type Company } from './companies';
import { Row, Section, Select, Switch, TextField } from './controls';

const WHO = [...COMPANY_OPTIONS, { value: 'ollama', label: 'Ollama (on this computer)' }];

const MODELS = [
  { value: 'opus', label: 'Opus 5.6 (best answers)' },
  { value: 'sonnet', label: 'Sonnet 5.6 (costs less)' },
  { value: 'haiku', label: 'Haiku 5.5 (costs least)' },
] as const;

/** Settings → AI: off until switched on here. */
export function AiPanel() {
  const { ai, aiProvider } = useSettings((s) => s.settings);
  const update = useSettings((s) => s.update);
  // Counts saved keys, so that a new one is looked at again.
  const [found, setFound] = useState<{ from: Company; models: string[]; n: number } | null>(null);
  return (
    <>
      <Section title="AI help">
        <Row
          label="Let me ask an AI"
          hint="Turns plain words into a command, and explains why a command failed. You see the exact text first, and nothing is sent until you press Send. Commands are put at the prompt, never run. Not in SSH panes."
        >
          <Switch
            label="Let me ask an AI"
            checked={ai}
            onChange={(on) => {
              update({ ai: on });
              // The core holds the switch: tell it now, not after the usual pause.
              void flushSettings();
            }}
          />
        </Row>
      </Section>
      {ai && (
        <>
          <PasteKey
            onSaved={(from, models) => {
              setFound((f) => ({ from, models, n: (f?.n ?? 0) + 1 }));
            }}
          />
          <Section title="Who answers">
            <Row
              label="Who answers"
              hint="Companies answer over the internet with your own key. Ollama runs a model on this computer, so nothing leaves it."
            >
              <Select
                label="Who answers"
                value={aiProvider}
                options={WHO}
                width="w-56"
                onChange={(v) => {
                  update({ aiProvider: v as AiProvider });
                }}
              />
            </Row>
            {aiProvider === 'ollama' ? (
              <LocalModels />
            ) : (
              <CompanyRows
                key={`${aiProvider}${String(found?.n)}`}
                company={aiProvider}
                known={found?.from === aiProvider ? found.models : []}
              />
            )}
          </Section>
          <p className="leading-relaxed text-fg-muted">
            This key is for questions only. The Agent panel runs Claude Code, which needs its own
            sign-in with Anthropic.
          </p>
        </>
      )}
    </>
  );
}

/** The model and the key at one company. */
function CompanyRows({ company, known }: { company: Company; known: string[] }) {
  const [status, setStatus] = useState<AiKeyStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { name, note } = COMPANIES[company];

  const refresh = () =>
    aiKeyStatus(company)
      .then(setStatus)
      .catch((err: unknown) => {
        setError(errorMessage(err));
      });
  useEffect(() => {
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mounted anew for each company
  }, []);

  if (!status) return error === null ? null : <Problem>{error}</Problem>;
  if (!status.keychain) {
    return <Problem>This system has no keychain, so Lumen can’t keep an API key safely.</Problem>;
  }
  return (
    <>
      {status.saved && (company === 'claude' ? <ClaudeModel /> : <Model {...{ company, known }} />)}
      <Row label={`Key for ${name}`} hint={note}>
        {status.saved ? (
          <span className="flex items-center gap-2.5">
            <span className="text-fg-muted">Saved</span>
            <Button
              onClick={() => {
                setError(null);
                aiKeyRemove(company)
                  .catch((err: unknown) => {
                    setError(errorMessage(err));
                  })
                  .finally(() => void refresh());
              }}
            >
              Remove
            </Button>
          </span>
        ) : (
          <GetKey from={company} />
        )}
      </Row>
      {error !== null && <Problem>{error}</Problem>}
    </>
  );
}

function Model({ company, known }: { company: Company; known: string[] }) {
  const model = useSettings((s) => s.settings.aiModels[company]) ?? '';
  const [models, setModels] = useState(known);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const options = [...new Set([...(model === '' ? [] : [model]), ...models])];

  // Asks the company, so only on a click.
  const look = async () => {
    setBusy(true);
    setError(null);
    try {
      setModels(await aiModels(company));
    } catch (err) {
      setError(errorMessage(err));
    }
    setBusy(false);
  };

  return (
    <>
      <Row label="Model" hint="The one Lumen suggests first does well and costs little.">
        <div className="flex items-center gap-2">
          {options.length > 0 && (
            <Select
              label="Model"
              value={model}
              options={options.map((name) => ({ value: name, label: name }))}
              width="w-56"
              onChange={(v) => {
                const { settings, update } = useSettings.getState();
                update({ aiModels: { ...settings.aiModels, [company]: v } });
              }}
            />
          )}
          {models.length === 0 && (
            <Button disabled={busy} onClick={() => void look()}>
              {busy ? 'Looking…' : 'Show others'}
            </Button>
          )}
        </div>
      </Row>
      {error !== null && <Problem>{error}</Problem>}
    </>
  );
}

function ClaudeModel() {
  const model = useSettings((s) => s.settings.claudeModel);
  const update = useSettings((s) => s.update);
  return (
    <Row label="Model" hint={HINTS[model]}>
      <Select
        label="Model"
        value={model}
        options={MODELS}
        width="w-56"
        onChange={(v) => {
          const chosen = MODELS.find((m) => m.value === v);
          if (chosen) update({ claudeModel: chosen.value });
        }}
      />
    </Row>
  );
}

const FALLBACK =
  'If a safety filter declines a question, another Claude model may answer; the answer says which.';
const HINTS = {
  opus: `Anthropic keeps what you send to Opus 5.6 for 30 days. ${FALLBACK}`,
  sonnet: FALLBACK,
  haiku: undefined,
};

function LocalModels() {
  const { ollamaModel, ollamaPort } = useSettings((s) => s.settings);
  const update = useSettings((s) => s.update);
  const [models, setModels] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [port, setPort] = useState(String(ollamaPort));

  const refresh = () =>
    flushSettings() // the core goes by the saved port
      .then(aiOllamaModels)
      .then((found) => {
        setModels(found);
        setError(null);
      })
      .catch((err: unknown) => {
        setModels(null);
        setError(errorMessage(err));
      });
  useEffect(() => {
    void refresh();
  }, []);

  const options = [...new Set([...(ollamaModel === '' ? [] : [ollamaModel]), ...(models ?? [])])];
  return (
    <>
      <Row
        label="Model"
        hint="The models installed on this computer. Models that run on Ollama’s own servers are left out."
      >
        <div className="flex items-center gap-2">
          {options.length > 0 && (
            <Select
              label="Model"
              value={ollamaModel}
              options={options.map((name) => ({ value: name, label: name }))}
              onChange={(v) => {
                update({ ollamaModel: v });
              }}
            />
          )}
          <Button onClick={() => void refresh()}>Look again</Button>
        </div>
      </Row>
      <Row label="Port" hint="Where Ollama listens on this computer. Usually 11434.">
        <TextField
          label="Port"
          value={port}
          width="w-24"
          mono
          onChange={(v) => {
            setPort(v);
            const n = Number(v);
            if (Number.isInteger(n) && n > 0 && n < 65_536) update({ ollamaPort: n });
          }}
        />
      </Row>
      {error !== null && <Problem>{error}</Problem>}
      {models?.length === 0 && (
        <p className="mt-2 text-fg-muted">
          No models are installed. Get one with{' '}
          <code className="font-mono text-[12px]">ollama pull</code>, then look again.
        </p>
      )}
    </>
  );
}
