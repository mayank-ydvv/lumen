import { useEffect, useState } from 'react';
import { errorMessage } from '../ipc';
import { aiKeySet, aiKeyStatus, aiOllamaModels, type AiKeyStatus } from '../ipc/ai';
import { flushSettings, useSettings } from '../store/settings';
import { Button, input, Problem } from '../workflows/ui';
import { Row, Section, Segmented, Select, Switch, TextField } from './controls';

const PROVIDERS = [
  { value: 'claude', label: 'Claude' },
  { value: 'ollama', label: 'Ollama' },
] as const;

const MODELS = [
  { value: 'opus', label: 'Opus 5.6 (best answers)' },
  { value: 'sonnet', label: 'Sonnet 5.6 (costs less)' },
  { value: 'haiku', label: 'Haiku 5.5 (costs least)' },
] as const;

/** Settings → AI: off until switched on here. */
export function AiPanel() {
  const { ai, aiProvider } = useSettings((s) => s.settings);
  const update = useSettings((s) => s.update);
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
        {ai && (
          <Row
            label="Who answers"
            hint="Claude answers over the internet with your own Anthropic account. Ollama runs a model on this computer, so nothing leaves it."
          >
            <Segmented
              label="Who answers"
              value={aiProvider}
              options={PROVIDERS}
              onChange={(v) => {
                update({ aiProvider: v });
              }}
            />
          </Row>
        )}
      </Section>
      {ai && (aiProvider === 'claude' ? <Claude /> : <LocalModels />)}
    </>
  );
}

function Claude() {
  const model = useSettings((s) => s.settings.claudeModel);
  const update = useSettings((s) => s.update);
  return (
    <Section title="Claude">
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
      <ApiKey />
    </Section>
  );
}

const FALLBACK =
  'If a safety filter declines a question, another Claude model may answer; the answer says which.';
const HINTS = {
  opus: `Anthropic keeps what you send to Opus 5.6 for 30 days. ${FALLBACK}`,
  sonnet: FALLBACK,
  haiku: undefined,
};

/** The key goes to the core once and can't be read back. */
function ApiKey() {
  const [status, setStatus] = useState<AiKeyStatus | null>(null);
  const [key, setKey] = useState('');
  const [error, setError] = useState<string | null>(null);

  const refresh = () =>
    aiKeyStatus()
      .then(setStatus)
      .catch((err: unknown) => {
        setError(errorMessage(err));
      });
  useEffect(() => {
    void refresh();
  }, []);

  const change = async (to: string | null) => {
    setError(null);
    setKey('');
    try {
      await aiKeySet(to);
    } catch (err) {
      setError(errorMessage(err));
    }
    await refresh();
  };

  if (!status) return error === null ? null : <Problem>{error}</Problem>;
  if (!status.keychain) {
    return <Problem>This system has no keychain, so Lumen can’t keep an API key safely.</Problem>;
  }
  return (
    <>
      <Row
        label="API key"
        hint="From the Claude Console (platform.claude.com). It is kept in your system’s keychain. Questions are billed to your account."
      >
        {status.saved ? (
          <span className="flex items-center gap-2.5">
            <span className="text-fg-muted">Saved</span>
            <Button onClick={() => void change(null)}>Remove</Button>
          </span>
        ) : (
          <form
            className="flex items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (key.trim() !== '') void change(key);
            }}
          >
            <input
              type="password"
              aria-label="API key"
              placeholder="sk-ant-…"
              autoComplete="off"
              spellCheck={false}
              value={key}
              onChange={(e) => {
                setKey(e.target.value);
              }}
              className={`${input} w-44 font-mono text-[12px]`}
            />
            <Button primary submit disabled={key.trim() === ''}>
              Save
            </Button>
          </form>
        )}
      </Row>
      {error !== null && <Problem>{error}</Problem>}
    </>
  );
}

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
    <Section title="Ollama">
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
    </Section>
  );
}
