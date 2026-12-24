import { ExternalLink } from 'lucide-react';
import { useEffect, useState } from 'react';
import { errorMessage } from '../ipc';
import { aiKeyRecognise, aiKeySave, type AiKeyGuess } from '../ipc/ai';
import { openUrl } from '../ipc/pty';
import { flushSettings, useSettings } from '../store/settings';
import { Button, input, Problem } from '../workflows/ui';
import { COMPANIES, COMPANY_OPTIONS, isCompany, type Company } from './companies';
import { Section, Select } from './controls';

/** Saves the choice a working key brings with it: its company, and a good model there. */
function choose(provider: Company, models: string[]) {
  const { settings, update } = useSettings.getState();
  const before = settings.aiModels[provider];
  const model = before !== undefined && models.includes(before) ? before : models[0];
  update({
    aiProvider: provider,
    ...(model !== undefined && { aiModels: { ...settings.aiModels, [provider]: model } }),
  });
  return flushSettings();
}

/** One box for a key of any company. The key goes to the core and can't be read back. */
export function PasteKey({ onSaved }: { onSaved: (from: Company, models: string[]) => void }) {
  const [text, setText] = useState('');
  const [guess, setGuess] = useState<AiKeyGuess | null>(null);
  const [named, setNamed] = useState<Company | ''>('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<Company | null>(null);

  useEffect(() => {
    let gone = false;
    if (text.trim() === '') return;
    void aiKeyRecognise(text)
      .then((g) => {
        if (!gone) setGuess(g);
      })
      .catch(() => null); // saving says what is wrong
    return () => {
      gone = true;
    };
  }, [text]);

  const seen = text.trim() === '' ? null : guess;
  const own = seen?.provider;
  const owner = own && own !== 'ollama' ? own : null;
  const unclear = seen?.key === true && owner === null;
  const to = owner ?? (unclear && named !== '' ? named : null);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await flushSettings(); // the core goes by the saved switch
      const { provider, models } = await aiKeySave(text, to);
      if (provider === 'ollama') return;
      await choose(provider, models);
      setText('');
      setNamed('');
      setSaved(provider);
      onSaved(provider, models);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section title="Your AI key">
      <form
        className="py-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim() !== '' && !busy && !(unclear && to === null)) void save();
        }}
      >
        <label className="block">
          <span className="block text-fg">Paste your AI key</span>
          <span className="mt-0.5 mb-2 block text-fg-faint">
            From any company in the list below. Lumen sees whose key it is. A line from an .env file
            works too. It is kept in your system’s keychain.
          </span>
          <input
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={text}
            disabled={busy}
            onChange={(e) => {
              setText(e.target.value);
              setError(null);
              setSaved(null);
            }}
            className={`${input} w-full font-mono text-[12px]`}
          />
        </label>
        <div role="status" className="leading-relaxed">
          {unclear && (
            <p className="mt-2 text-fg-muted">
              This key doesn’t say whose it is. Lumen won’t try it at several companies, because
              each of them would then have your key. Whose is it?
            </p>
          )}
          {to !== null && (
            <p className="mt-2 text-fg-muted">
              {owner !== null && (
                <b className="font-medium text-fg">This is a key for {COMPANIES[to].name}. </b>
              )}
              {COMPANIES[to].note}
            </p>
          )}
          {saved !== null && (
            <p className="mt-2 text-ok">
              It works. {COMPANIES[saved].name} answers your questions now.
            </p>
          )}
        </div>
        <div className="mt-2.5 flex flex-wrap items-center gap-2 empty:hidden">
          {unclear && (
            <Select
              label="Whose key is it?"
              value={named}
              options={COMPANY_OPTIONS}
              onChange={(v) => {
                if (isCompany(v)) setNamed(v);
              }}
            />
          )}
          {text.trim() !== '' && (
            <Button primary submit disabled={busy || (unclear && to === null)}>
              {busy ? 'Checking…' : 'Save and check'}
            </Button>
          )}
        </div>
        {error !== null && <Problem>{error}</Problem>}
      </form>
      <details className="text-fg-muted">
        <summary className="cursor-pointer rounded-control outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-accent">
          No key yet?
        </summary>
        <p className="mt-1.5 leading-relaxed">
          A key is a long password that a company gives you for its AI. Google and Groq have a free
          tier: sign in there, make a key, copy it and paste it above.
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          <GetKey from="google" />
          <GetKey from="groq" />
        </div>
      </details>
    </Section>
  );
}

/** Opens the page where a company gives out keys. */
export function GetKey({ from }: { from: Company }) {
  const [error, setError] = useState<string | null>(null);
  const { name, keys } = COMPANIES[from];
  return (
    <>
      <Button
        onClick={() => {
          openUrl(keys).catch((err: unknown) => {
            setError(errorMessage(err));
          });
        }}
      >
        Get a key from {name} <ExternalLink size={12} aria-hidden />
      </Button>
      {error !== null && <Problem>{error}</Problem>}
    </>
  );
}
