import { Plus, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { Profile } from '../ipc';
import { envToText, newProfileId, paneLook, parseEnv, useProfiles } from '../store/profiles';
import { useSettings } from '../store/settings';
import { allThemes } from '../themes';
import { Row, Section, Select, Switch, TextField } from './controls';
import { PreviewTerminal } from './PreviewTerminal';

/** Radix Select reserves the empty value. */
const DEFAULT = 'lumen:default';

function ProfileEditor({
  profile,
  onChange,
}: {
  profile: Profile;
  onChange: (p: Profile) => void;
}) {
  const shells = useProfiles((s) => s.shells);
  const theme = useSettings((s) => s.theme);
  const settings = useSettings((s) => s.settings);
  const look = useMemo(
    () => paneLook(profile.id, { theme, settings }, [profile]),
    [profile, theme, settings],
  );
  // Typed text keeps its own state so half-typed lines (e.g. `FOO`) aren't dropped.
  const [envText, setEnvText] = useState(() => envToText(profile.env));
  const [argsText, setArgsText] = useState(() => profile.args.join(' '));

  const shellOptions = [
    { value: DEFAULT, label: 'Default shell' },
    ...shells.map((s) => ({ value: s.id, label: s.name })),
  ];
  if (profile.program && !shells.some((s) => s.id === profile.program)) {
    shellOptions.push({ value: profile.program, label: profile.program });
  }

  return (
    <>
      <PreviewTerminal theme={look.theme} settings={look.settings} />
      <Section title="Profile">
        <Row label="Name">
          <TextField
            label="Profile name"
            value={profile.name}
            onChange={(name) => {
              onChange({ ...profile, name });
            }}
          />
        </Row>
        <Row label="Shell">
          <Select
            label="Shell"
            value={profile.program ?? DEFAULT}
            options={shellOptions}
            width="w-64"
            onChange={(v) => {
              onChange({ ...profile, program: v === DEFAULT ? null : v });
            }}
          />
        </Row>
        <Row label="Arguments" hint="Separated by spaces. Empty keeps the shell's own.">
          <TextField
            label="Arguments"
            value={argsText}
            mono
            placeholder="-l"
            onChange={(text) => {
              setArgsText(text);
              onChange({ ...profile, args: text.split(/\s+/).filter(Boolean) });
            }}
          />
        </Row>
        <Row label="Starting folder">
          <TextField
            label="Starting folder"
            value={profile.cwd ?? ''}
            mono
            placeholder="Home folder"
            onChange={(cwd) => {
              onChange({ ...profile, cwd: cwd.trim() || null });
            }}
          />
        </Row>
        <Row label="Environment" hint="One KEY=value per line.">
          <textarea
            aria-label="Environment variables"
            value={envText}
            rows={3}
            spellCheck={false}
            placeholder="NODE_ENV=development"
            onChange={(e) => {
              setEnvText(e.target.value);
              onChange({ ...profile, env: parseEnv(e.target.value) });
            }}
            className="w-64 resize-y rounded-control border border-line bg-chrome px-2.5 py-1.5 font-mono text-[12px] text-fg select-text placeholder:text-fg-faint hover:border-line-strong focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
          />
        </Row>
      </Section>
      <Section title="Typing">
        <Row
          label="Use the shell’s own editor"
          hint="For vi mode, custom key bindings or widgets. The input box stays off in this profile."
        >
          <Switch
            label="Use the shell’s own editor"
            checked={profile.rawInput}
            onChange={(rawInput) => {
              onChange({ ...profile, rawInput });
            }}
          />
        </Row>
      </Section>
      <Section title="Look">
        <Row label="Theme">
          <Select
            label="Profile theme"
            value={profile.theme ?? DEFAULT}
            options={[
              { value: DEFAULT, label: 'Same as app' },
              ...allThemes(settings.ownThemes).map((t) => ({ value: t.id, label: t.name })),
            ]}
            onChange={(v) => {
              onChange({ ...profile, theme: v === DEFAULT ? null : v });
            }}
          />
        </Row>
        <Row label="Font size">
          <Select
            label="Profile font size"
            value={profile.fontSize == null ? DEFAULT : String(profile.fontSize)}
            options={[
              { value: DEFAULT, label: 'Same as app' },
              ...[11, 12, 13, 13.5, 14, 15, 16, 18, 20].map((n) => ({
                value: String(n),
                label: `${String(n)} px`,
              })),
            ]}
            onChange={(v) => {
              onChange({ ...profile, fontSize: v === DEFAULT ? null : Number(v) });
            }}
          />
        </Row>
      </Section>
    </>
  );
}

export function ProfilesPanel() {
  const profiles = useProfiles((s) => s.profiles);
  const shells = useProfiles((s) => s.shells);
  const setProfiles = useProfiles((s) => s.setProfiles);
  const settings = useSettings((s) => s.settings);
  const update = useSettings((s) => s.update);
  const [selected, setSelected] = useState<string | undefined>(profiles[0]?.id);
  const current = profiles.find((p) => p.id === selected);

  useEffect(() => {
    void useProfiles.getState().loadShells();
  }, []);

  const add = () => {
    const profile: Profile = {
      id: newProfileId(profiles),
      name: `Profile ${String(profiles.length + 1)}`,
      program: null,
      args: [],
      cwd: null,
      env: [],
      theme: null,
      fontSize: null,
      rawInput: false,
    };
    setProfiles([...profiles, profile]);
    setSelected(profile.id);
  };

  const remove = (id: string) => {
    const rest = profiles.filter((p) => p.id !== id);
    setProfiles(rest);
    setSelected(rest[0]?.id);
    if (settings.defaultProfile === id) update({ defaultProfile: null });
  };

  return (
    <>
      <Section title="New tabs">
        <Row label="Open with" hint="Used by the + button and by new windows.">
          <Select
            label="Default profile"
            value={settings.defaultProfile ?? DEFAULT}
            width="w-56"
            options={[
              { value: DEFAULT, label: 'Default shell' },
              ...profiles.map((p) => ({ value: p.id, label: p.name })),
              ...shells.map((s) => ({ value: s.id, label: s.name })),
            ]}
            onChange={(v) => {
              update({ defaultProfile: v === DEFAULT ? null : v });
            }}
          />
        </Row>
      </Section>
      <Section title="Profiles">
        <div className="flex flex-wrap items-center gap-1.5 pt-2 pb-4">
          {profiles.map((p) => (
            <button
              key={p.id}
              type="button"
              aria-pressed={p.id === selected}
              onClick={() => {
                setSelected(p.id);
              }}
              className={`rounded-control border px-2.5 py-1 transition-colors ${
                p.id === selected
                  ? 'border-accent bg-accent-soft text-fg'
                  : 'border-line text-fg-muted hover:border-line-strong hover:text-fg'
              }`}
            >
              {p.name || 'Untitled'}
            </button>
          ))}
          <button
            type="button"
            onClick={add}
            className="flex items-center gap-1 rounded-control px-2 py-1 text-fg-muted hover:bg-hover hover:text-fg"
          >
            <Plus size={14} aria-hidden /> New profile
          </button>
          {current && (
            <button
              type="button"
              aria-label={`Delete ${current.name}`}
              onClick={() => {
                remove(current.id);
              }}
              className="ml-auto flex items-center gap-1 rounded-control px-2 py-1 text-fg-faint hover:bg-hover hover:text-danger"
            >
              <Trash2 size={14} aria-hidden /> Delete
            </button>
          )}
        </div>
        {current ? (
          <ProfileEditor
            key={current.id}
            profile={current}
            onChange={(next) => {
              setProfiles(profiles.map((p) => (p.id === next.id ? next : p)));
            }}
          />
        ) : (
          <p className="pb-2 text-fg-muted">
            A profile is a shell with its own folder, environment and look, e.g. “Work” starting in
            your project with its own theme. Create one to see a live preview.
          </p>
        )}
      </Section>
    </>
  );
}
