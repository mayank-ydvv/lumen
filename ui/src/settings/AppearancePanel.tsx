import { RadioGroup } from 'radix-ui';
import { useEffect, useState } from 'react';
import { listFonts, type Look, type Settings } from '../ipc';
import { switchLook, useSettings } from '../store/settings';
import { allThemes } from '../themes';
import { Row, Section, Segmented, Select, Slider, Switch } from './controls';
import { ThemeCard } from './ThemeCard';

/** Radix Select reserves the empty value, so the built-in font gets its own id. */
const BUNDLED_ID = 'lumen:bundled';
const BUNDLED = { value: BUNDLED_ID, label: 'JetBrains Mono (built in)' };

/** Installed monospace fonts, fetched when this panel first opens (never at startup). */
function useFonts(): string[] {
  const [fonts, setFonts] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    listFonts()
      .then((f) => {
        if (live) setFonts(f);
      })
      .catch(() => undefined); // the built-in font stays available
    return () => {
      live = false;
    };
  }, []);
  return fonts;
}

const CURSORS = [
  { value: 'bar', label: 'Bar' },
  { value: 'block', label: 'Block' },
  { value: 'underline', label: 'Underline' },
] as const satisfies readonly { value: Settings['cursorStyle']; label: string }[];

const LOOKS = [
  { value: 'minimal', label: 'Minimal' },
  { value: 'notebook', label: 'Notebook' },
  { value: 'classic', label: 'Classic' },
] as const satisfies readonly { value: Look; label: string }[];

export function AppearancePanel() {
  const settings = useSettings((s) => s.settings);
  const update = useSettings((s) => s.update);
  const fonts = useFonts();
  const fontOptions = [
    BUNDLED,
    ...fonts.filter((f) => f !== 'JetBrains Mono').map((f) => ({ value: f, label: f })),
  ];
  // Keep a saved font selectable even if it is no longer installed.
  if (settings.fontFamily && !fonts.includes(settings.fontFamily)) {
    fontOptions.push({ value: settings.fontFamily, label: `${settings.fontFamily} (missing)` });
  }

  return (
    <>
      <Section title="Look">
        <Row
          label="Main screen"
          hint="Minimal shows your commands and their output, and little else. Notebook numbers them and writes notes in the margin. Classic is a plain terminal."
        >
          <Segmented
            label="Main screen"
            value={settings.look ?? 'minimal'}
            options={LOOKS}
            onChange={(look) => {
              update(switchLook(settings.theme, look));
            }}
          />
        </Row>
        {settings.look !== 'notebook' && settings.look !== 'classic' && (
          <Row
            label="Line at the bottom"
            hint="How busy the computer is, and the time. Read on this computer, never sent."
          >
            <Switch
              label="Line at the bottom"
              checked={settings.computerLine !== false}
              onChange={(computerLine) => {
                update({ computerLine });
              }}
            />
          </Row>
        )}
      </Section>
      <Section title="Theme">
        <RadioGroup.Root
          aria-label="Theme"
          value={settings.theme}
          onValueChange={(theme) => {
            update({ theme });
          }}
          className="grid grid-cols-3 gap-2.5 pt-2"
        >
          {allThemes().map((t) => (
            <ThemeCard key={t.id} theme={t} selected={t.id === settings.theme} />
          ))}
        </RadioGroup.Root>
      </Section>
      <Section title="Text">
        <Row label="Font" hint="Monospace fonts installed on this computer.">
          <Select
            label="Font"
            value={settings.fontFamily || BUNDLED_ID}
            options={fontOptions}
            width="w-56"
            fontPreview
            onChange={(v) => {
              update({ fontFamily: v === BUNDLED_ID ? '' : v });
            }}
          />
        </Row>
        <Row label="Size">
          <Slider
            label="Font size"
            value={settings.fontSize}
            min={9}
            max={24}
            step={0.5}
            format={(v) => `${String(v)} px`}
            onChange={(fontSize) => {
              update({ fontSize });
            }}
          />
        </Row>
        <Row label="Line height">
          <Slider
            label="Line height"
            value={settings.lineHeight}
            min={1}
            max={2}
            step={0.05}
            format={(v) => v.toFixed(2)}
            onChange={(lineHeight) => {
              update({ lineHeight });
            }}
          />
        </Row>
      </Section>
      <Section title="Cursor">
        <Row label="Shape">
          <Segmented
            label="Cursor shape"
            value={settings.cursorStyle}
            options={CURSORS}
            onChange={(cursorStyle) => {
              update({ cursorStyle });
            }}
          />
        </Row>
        <Row label="Blink">
          <Switch
            label="Cursor blink"
            checked={settings.cursorBlink}
            onChange={(cursorBlink) => {
              update({ cursorBlink });
            }}
          />
        </Row>
      </Section>
      <Section title="Accessibility">
        <Row
          label="Screen reader"
          hint="Lets a screen reader read the terminal, and says when a command ends. Uses more memory."
        >
          <Switch
            label="Screen reader"
            checked={settings.screenReader}
            onChange={(screenReader) => {
              update({ screenReader });
            }}
          />
        </Row>
        <Row
          label="Reduce motion"
          hint="Turns off animations and the blinking cursor. Animations are also off when your system asks for that."
        >
          <Switch
            label="Reduce motion"
            checked={settings.reduceMotion}
            onChange={(reduceMotion) => {
              update({ reduceMotion });
            }}
          />
        </Row>
      </Section>
    </>
  );
}
