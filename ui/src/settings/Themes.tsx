import { RadioGroup } from 'radix-ui';
import { useState } from 'react';
import type { OwnTheme } from '../ipc';
import { useSettings } from '../store/settings';
import { allThemes, themeById } from '../themes';
import { copyOf, fromText, MOST_OWN, toText } from '../themes/own';
import { Button, Problem } from '../workflows/ui';
import { ThemeCard } from './ThemeCard';
import { ThemeEditor } from './ThemeEditor';

/** The gallery, and the person's own themes. */
export function Themes() {
  const chosen = useSettings((s) => s.settings.theme);
  const own = useSettings((s) => s.settings.ownThemes);
  const theme = useSettings((s) => s.theme);
  const update = useSettings((s) => s.update);
  /** What is open below the gallery. */
  const [open, setOpen] = useState<'edit' | 'paste' | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const mine = own.find((t) => t.id === chosen);
  const full = own.length >= MOST_OWN;

  const add = (made: OwnTheme, next: 'edit' | null) => {
    update({ ownThemes: [...own, made], theme: made.id });
    setOpen(next);
  };
  const remove = (gone: OwnTheme) => {
    const ownThemes = own.filter((t) => t.id !== gone.id);
    const rest = { ownThemes, highContrast: false };
    update({ ownThemes, theme: themeById(gone.base, rest).id });
    setOpen(null);
  };
  const share = (shared: OwnTheme) => {
    navigator.clipboard.writeText(toText(shared)).then(
      () => {
        setCopied(shared.id);
        setFailed(false);
      },
      () => {
        setFailed(true);
      },
    );
  };

  return (
    <>
      <RadioGroup.Root
        aria-label="Theme"
        value={chosen}
        onValueChange={(id) => {
          update({ theme: id });
          setOpen(null);
          setCopied(null);
        }}
        className="grid grid-cols-3 gap-2.5 pt-2"
      >
        {allThemes(own).map((t) => (
          <ThemeCard key={t.id} theme={t} selected={t.id === chosen} />
        ))}
      </RadioGroup.Root>
      {open === 'edit' && mine ? (
        <ThemeEditor
          key={mine.id}
          theme={mine}
          onChange={(changed) => {
            const { ownThemes } = useSettings.getState().settings;
            update({ ownThemes: ownThemes.map((t) => (t.id === changed.id ? changed : t)) });
          }}
          onRemove={() => {
            remove(mine);
          }}
          onDone={() => {
            setOpen(null);
          }}
        />
      ) : open === 'paste' ? (
        <PasteTheme
          onAdd={(text) => {
            const made = fromText(text, own);
            if (made) add(made, null);
            return made !== null;
          }}
          onCancel={() => {
            setOpen(null);
          }}
        />
      ) : (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button
            primary
            disabled={full}
            onClick={() => {
              add(copyOf(theme, own), 'edit');
            }}
          >
            New theme
          </Button>
          {mine && (
            <>
              <Button
                onClick={() => {
                  setOpen('edit');
                }}
              >
                Edit {mine.name}
              </Button>
              <Button
                onClick={() => {
                  share(mine);
                }}
              >
                {copied === mine.id ? 'Copied' : 'Copy to share'}
              </Button>
            </>
          )}
          <Button
            disabled={full}
            onClick={() => {
              setOpen('paste');
            }}
          >
            Paste a theme
          </Button>
          <span role="status" className="text-fg-faint">
            {full
              ? `You have ${String(MOST_OWN)} themes. Delete one to make another.`
              : copied !== null && copied === mine?.id
                ? 'Send the copied text to someone. They paste it here.'
                : `A new theme starts with the colours of ${theme.name}.`}
          </span>
          {failed && <Problem>The theme could not be copied.</Problem>}
        </div>
      )}
    </>
  );
}

function PasteTheme(props: { onAdd: (text: string) => boolean; onCancel: () => void }) {
  const [text, setText] = useState('');
  const [wrong, setWrong] = useState(false);
  return (
    <form
      aria-label="Paste a theme"
      className="mt-3"
      onSubmit={(e) => {
        e.preventDefault();
        setWrong(!props.onAdd(text));
      }}
    >
      <textarea
        aria-label="Copied theme"
        autoFocus
        rows={5}
        spellCheck={false}
        value={text}
        placeholder="Paste the text of a theme that someone copied for you."
        onChange={(e) => {
          setText(e.target.value);
          setWrong(false);
        }}
        className="w-full resize-none rounded-control border border-line bg-chrome px-2.5 py-1.5 font-mono text-[12px] text-fg select-text outline-none placeholder:text-fg-faint focus-visible:ring-2 focus-visible:ring-accent"
      />
      {wrong && (
        <Problem>This isn’t a theme from Lumen, or a part is missing. Copy it again.</Problem>
      )}
      <div className="mt-2 flex gap-2">
        <Button primary submit disabled={text.trim() === ''}>
          Add theme
        </Button>
        <Button onClick={props.onCancel}>Cancel</Button>
      </div>
    </form>
  );
}
