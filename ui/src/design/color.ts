/** Colour maths for the design tokens. Colours are `#rrggbb`. */

type Triple = [number, number, number];

const toLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toGamma = (c: number): number =>
  c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;

function linear(hex: string): Triple {
  return [1, 3, 5].map((i) => toLinear(parseInt(hex.slice(i, i + 2), 16) / 255)) as Triple;
}

function toOklab(hex: string): Triple {
  const [r, g, b] = linear(hex);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function fromOklab([L, a, b]: Triple): string {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const rgb = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  const byte = (c: number) => Math.round(255 * toGamma(Math.min(1, Math.max(0, c))));
  return `#${rgb.map((c) => byte(c).toString(16).padStart(2, '0')).join('')}`;
}

/** `share` (0 to 1) of `b` in `a`, as CSS `color-mix(in oklab, a, b share)` does. */
export function mix(a: string, b: string, share: number): string {
  const [x, y] = [toOklab(a), toOklab(b)];
  return fromOklab(x.map((v, i) => v + ((y[i] ?? v) - v) * share) as Triple);
}

/** What is seen where `top` with opacity `alpha` lies on `under`. */
export function over(top: string, under: string, alpha: number): string {
  const byte = (hex: string, i: number) => parseInt(hex.slice(i, i + 2), 16);
  const at = (i: number) => Math.round(byte(top, i) * alpha + byte(under, i) * (1 - alpha));
  return `#${[1, 3, 5].map((i) => at(i).toString(16).padStart(2, '0')).join('')}`;
}

/** WCAG relative luminance, 0 (black) to 1 (white). */
export function luminance(hex: string): number {
  const [r, g, b] = linear(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast of two colours, 1 to 21. */
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** `color`, moved towards white or black only as far as it takes to reach the contrast `min`
 * on every surface. At most 25 steps. */
export function legible(color: string, surfaces: readonly string[], min: number): string {
  const least = (end: string) => Math.min(...surfaces.map((s) => contrast(s, end)));
  const white = least('#ffffff');
  const end = white >= min || white >= least('#000000') ? '#ffffff' : '#000000';
  for (let step = 0; step < 25; step++) {
    const tried = mix(color, end, step / 25);
    if (surfaces.every((s) => contrast(tried, s) >= min)) return tried;
  }
  return end;
}
