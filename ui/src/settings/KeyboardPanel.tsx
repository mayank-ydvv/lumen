import { RotateCcw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  ACTION_IDS,
  ACTIONS,
  chordOf,
  formatChord,
  isModifierOnly,
  resolveBindings,
  setOverride,
  type ActionId,
  type Preset,
} from '../keys/keymap';
import { OS } from '../platform';
import { useSettings } from '../store/settings';
import { useUi } from '../store/ui';
import { Row, Section, Select } from './controls';

const PRESETS: { value: Preset; label: string }[] = [
  { value: 'lumen', label: 'Lumen' },
  { value: 'vscode', label: 'VS Code' },
  { value: 'iterm', label: 'iTerm2' },
];

const GROUPS = ['Tabs', 'Panes', 'App'] as const;

function Chord({ chord }: { chord: string }) {
  return (
    <kbd className="rounded-[5px] border border-line-strong bg-chrome px-1.5 py-0.5 font-mono text-[11.5px] text-fg">
      {formatChord(chord, OS)}
    </kbd>
  );
}

interface Recording {
  action: ActionId;
  conflict?: { chord: string; owner: ActionId };
}

/** Captures the next chord typed while `active`; Escape cancels, Backspace unbinds. */
function useChordCapture(
  active: boolean,
  onChord: (chord: string | null) => void,
  onCancel: () => void,
) {
  const setRecordingKeys = useUi((s) => s.setRecordingKeys);
  // Latest callbacks without re-subscribing on every render.
  const handlers = useRef({ onChord, onCancel });
  useEffect(() => {
    handlers.current = { onChord, onCancel };
  });
  useEffect(() => {
    if (!active) return;
    const { current } = handlers;
    setRecordingKeys(true);
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation(); // keep Escape from closing the dialog
      if (isModifierOnly(e)) return;
      const bare = !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;
      if (bare && e.key === 'Escape') current.onCancel();
      else if (bare && (e.key === 'Backspace' || e.key === 'Delete')) current.onChord(null);
      else if (!bare || /^F\d+$/.test(e.key)) current.onChord(chordOf(e));
      // A bare letter alone would steal typing from the shell: ignore it.
    };
    window.addEventListener('keydown', onKey, { capture: true });
    return () => {
      window.removeEventListener('keydown', onKey, { capture: true });
      setRecordingKeys(false);
    };
  }, [active, setRecordingKeys]);
}

export function KeyboardPanel() {
  const settings = useSettings((s) => s.settings);
  const update = useSettings((s) => s.update);
  const [recording, setRecording] = useState<Recording | undefined>();
  const overrides = settings.keybindings;
  const bindings = resolveBindings(settings.keymapPreset, OS, overrides);
  const overridden = new Set(overrides.map((o) => o.action));

  const assign = (action: ActionId, chord: string | null) => {
    update({ keybindings: setOverride(overrides, { action, chord }) });
    setRecording(undefined);
  };

  useChordCapture(
    recording !== undefined && recording.conflict === undefined,
    (chord) => {
      if (!recording) return;
      const owner =
        chord === null ? undefined : ACTION_IDS.find((id) => bindings[id].includes(chord));
      if (chord !== null && owner !== undefined && owner !== recording.action) {
        setRecording({ action: recording.action, conflict: { chord, owner } });
      } else {
        assign(recording.action, chord);
      }
    },
    () => {
      setRecording(undefined);
    },
  );

  return (
    <>
      <Section title="Preset">
        <Row label="Start from" hint="Your own changes below are kept when you switch.">
          <div className="flex items-center gap-2">
            {overrides.length > 0 && (
              <button
                type="button"
                className="rounded-control px-2 py-1 text-fg-muted hover:bg-hover hover:text-fg"
                onClick={() => {
                  update({ keybindings: [] });
                }}
              >
                Reset all
              </button>
            )}
            <Select
              label="Shortcut preset"
              value={settings.keymapPreset}
              options={PRESETS}
              width="w-36"
              onChange={(v) => {
                const preset = PRESETS.find((p) => p.value === v);
                if (preset) update({ keymapPreset: preset.value });
              }}
            />
          </div>
        </Row>
      </Section>
      {GROUPS.map((group) => (
        <Section key={group} title={group}>
          {ACTION_IDS.filter((id) => ACTIONS[id].group === group).map((id) => {
            const isRecording = recording?.action === id;
            const conflict = isRecording ? recording.conflict : undefined;
            return (
              <div
                key={id}
                className={`flex min-h-10 items-center justify-between gap-4 border-b border-line py-1.5 last:border-b-0 ${isRecording ? 'text-fg' : ''}`}
              >
                <span className="text-fg">{ACTIONS[id].label}</span>
                <div className="flex items-center gap-1.5">
                  {conflict ? (
                    <>
                      <span className="text-fg-muted">
                        <Chord chord={conflict.chord} /> is used by {ACTIONS[conflict.owner].label}.
                      </span>
                      <button
                        type="button"
                        className="rounded-control bg-accent px-2 py-1 font-medium text-canvas"
                        onClick={() => {
                          assign(id, conflict.chord);
                        }}
                      >
                        Replace
                      </button>
                      <button
                        type="button"
                        className="rounded-control px-2 py-1 text-fg-muted hover:bg-hover"
                        onClick={() => {
                          setRecording(undefined);
                        }}
                      >
                        Cancel
                      </button>
                    </>
                  ) : isRecording ? (
                    <span
                      role="status"
                      className="animate-pulse rounded-[5px] border border-accent px-2 py-0.5 text-fg"
                    >
                      Press a shortcut…{' '}
                      <span className="text-fg-faint">Esc cancels · ⌫ clears</span>
                    </span>
                  ) : (
                    <>
                      {bindings[id].length === 0 && <span className="text-fg-faint">Not set</span>}
                      {bindings[id].map((c) => (
                        <Chord key={c} chord={c} />
                      ))}
                      {overridden.has(id) && (
                        <button
                          type="button"
                          aria-label={`Reset ${ACTIONS[id].label}`}
                          title="Back to the preset"
                          className="rounded-control p-1 text-fg-faint hover:bg-hover hover:text-fg"
                          onClick={() => {
                            update({ keybindings: overrides.filter((o) => o.action !== id) });
                          }}
                        >
                          <RotateCcw size={13} aria-hidden />
                        </button>
                      )}
                      <button
                        type="button"
                        aria-label={`Change shortcut for ${ACTIONS[id].label}`}
                        className="rounded-control px-2 py-1 text-fg-muted hover:bg-hover hover:text-fg"
                        onClick={() => {
                          setRecording({ action: id });
                        }}
                      >
                        Change
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </Section>
      ))}
    </>
  );
}
