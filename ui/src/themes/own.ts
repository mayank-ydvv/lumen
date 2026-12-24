/** Themes the person makes: three colours, from which all others follow. */
import { surfaces, textColors } from '../design/applyTheme';
import { contrast, legible, luminance, mix } from '../design/color';
import type { OwnTheme } from '../ipc';
import { ECLIPSE, MIDNIGHT, MINIMAL, MINIMAL_LIGHT, SUN } from './bundled';
import type { Theme } from './types';

/** Every bundled theme, in gallery order. */
export const THEMES: readonly Theme[] = [MINIMAL, MINIMAL_LIGHT, SUN, ECLIPSE, MIDNIGHT];

/** The core keeps no more. */
export const MOST_OWN = 50;
/** The longest name, in characters. */
export const NAME_MAX = 40;

const READ = 4.5;
const SEEN = 3;

/** White text can be read on it better than black. */
const isDark = (background: string): boolean => luminance(background) < 0.179;

function build(own: OwnTheme): Theme {
  const { background, text, accent } = own;
  const dark = isDark(background);
  const standard = dark ? MINIMAL : MINIMAL_LIGHT;
  const begun = THEMES.find((t) => t.id === own.base);
  // Program colours made for a dark page are no use on a light one.
  const base = begun?.kind === standard.kind ? begun : standard;
  const ink = (share: number) => mix(accent, background, share);
  const letters = base.letters && {
    face: base.letters.face,
    inks:
      base.accent === accent
        ? base.letters.inks
        : ([accent, ink(0.25), ink(0.45), ink(0.62), ink(0.76)] as const),
  };
  return {
    id: own.id,
    name: own.name,
    kind: standard.kind,
    accent,
    bright: mix(text, dark ? '#ffffff' : '#000000', 0.6),
    programContrast: READ,
    chrome: background,
    ownSignals: true,
    ...(letters && { letters }),
    terminal: {
      ...base.terminal,
      background,
      foreground: text,
      cursor: accent,
      cursorAccent: background,
      selectionBackground: mix(background, text, 0.22),
      white: text,
      brightBlack: mix(text, background, 0.4),
    },
  };
}

const built = new WeakMap<OwnTheme, Theme>();

/** The whole theme. The same object for the same `own`, so nothing is drawn again for nothing. */
export function ownTheme(own: OwnTheme): Theme {
  let theme = built.get(own);
  if (!theme) built.set(own, (theme = build(own)));
  return theme;
}

/** The first name of this kind that is still free: `My theme`, `My theme 2`. */
function freeName(name: string, own: readonly OwnTheme[]): string {
  let tried = name;
  for (let n = 2; own.some((t) => t.name === tried); n++) tried = `${name} ${String(n)}`;
  return tried;
}

const freeId = (own: readonly OwnTheme[]): string =>
  `own-${String(Math.max(0, ...own.map((t) => Number(t.id.slice(4)))) + 1)}`;

/** A new theme with the colours of `from`. */
export function copyOf(from: Theme, own: readonly OwnTheme[]): OwnTheme {
  const known = own.find((t) => t.id === from.id)?.base;
  return {
    id: freeId(own),
    name: freeName('My theme', own),
    background: from.terminal.background.toLowerCase(),
    text: from.terminal.foreground.toLowerCase(),
    accent: from.accent.toLowerCase(),
    base: known ?? THEMES.find((t) => t.id === from.id)?.id ?? MINIMAL.id,
  };
}

/** `#1A2b3c`, `1a2b3c` or `#abc` as `#rrggbb`; `null` when it is no colour. */
export function readColor(typed: string): string | null {
  const hex = typed.trim().replace(/^#/, '').toLowerCase();
  if (/^[0-9a-f]{6}$/.test(hex)) return `#${hex}`;
  if (/^[0-9a-f]{3}$/.test(hex)) return `#${hex.replace(/./g, '$&$&')}`;
  return null;
}

// Also what hides or turns text. At least all that the core refuses (`hidden.rs`): it would leave
// the theme out.
const HIDDEN = /[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\ufffb]/u;

/** Whether the core takes it as a name. */
export const isName = (name: string): boolean =>
  name.trim() !== '' && Array.from(name).length <= NAME_MAX && !HIDDEN.test(name);

/** All text of the window can be read, on every surface. */
function windowReads(own: OwnTheme): boolean {
  const theme = ownTheme(own);
  const colors = textColors(theme);
  const on = surfaces(theme, colors.accent);
  return Object.values(colors).every((c) => on.every((s) => contrast(c as string, s) >= READ));
}

export interface Hard {
  color: 'background' | 'text' | 'accent';
  /** The nearest shade that can be read. */
  better: string;
}

/** The colours that make something hard to read. The background is looked at last: one in the
 * middle leaves no room for text that stands out on a selected row. At most 20 steps. */
export function hardToRead(own: OwnTheme): Hard[] {
  const { background, text, accent } = own;
  const hard: Hard[] = [];
  if (contrast(text, background) < READ) {
    hard.push({ color: 'text', better: legible(text, [background], READ) });
  }
  if (contrast(accent, background) < SEEN) {
    hard.push({ color: 'accent', better: legible(accent, [background], SEEN) });
  }
  if (hard.length > 0 || windowReads(own)) return hard;
  const end = isDark(background) ? '#000000' : '#ffffff';
  for (let step = 1; step <= 20; step++) {
    const better = mix(background, end, step / 20);
    if (windowReads({ ...own, background: better })) return [{ color: 'background', better }];
  }
  return [];
}

/** The theme as text to send to someone. */
export function toText({ name, background, text, accent, base }: OwnTheme): string {
  return JSON.stringify({ lumenTheme: 1, name, background, text, accent, base }, null, 2);
}

/** A theme from text someone sent, or `null`. It can only hold a name and colours. */
export function fromText(shared: string, own: readonly OwnTheme[]): OwnTheme | null {
  let read: unknown;
  try {
    read = JSON.parse(shared);
  } catch {
    return null;
  }
  if (typeof read !== 'object' || read === null) return null;
  const at = (key: string): string => {
    const value = (read as Record<string, unknown>)[key];
    return typeof value === 'string' ? value : '';
  };
  const background = readColor(at('background'));
  const text = readColor(at('text'));
  const accent = readColor(at('accent'));
  const name = at('name').trim();
  if (!('lumenTheme' in read) || !background || !text || !accent || !isName(name)) return null;
  const free = freeName(name, own);
  return {
    id: freeId(own),
    name: isName(free) ? free : name,
    background,
    text,
    accent,
    base: THEMES.find((t) => t.id === at('base'))?.id ?? MINIMAL.id,
  };
}
