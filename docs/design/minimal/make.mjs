// Draws the "Minimal" redesign proposal: `node docs/design/minimal/make.mjs` writes one PNG per screen.
// Pictures only; nothing here is part of the app. Names and numbers are made up.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "../../..");
const { chromium } = createRequire(join(root, "tests/e2e/package.json"))(
  "@playwright/test",
);
const font = readFileSync(
  join(
    root,
    "ui/node_modules/@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2",
  ),
).toString("base64");
const css = readFileSync(join(here, "mockup.css"), "utf8");

const icons = {};
for (const n of "folder file-text git-branch container graduation-cap bot settings-2 play search plus x".split(
  " ",
)) {
  const { node } = (
    await import(
      join(root, "ui/node_modules/lucide-react/dist/esm/icons", `${n}.mjs`)
    )
  ).__iconData;
  icons[n] = node
    .map(
      ([t, a]) =>
        `<${t} ${Object.entries(a)
          .filter(([k]) => k !== "key")
          .map(([k, v]) => `${k}="${v}"`)
          .join(" ")}/>`,
    )
    .join("");
}
const i = (n, s = 14) =>
  `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${icons[n]}</svg>`;

// ---- the logo in letters: the face in yellow, the rings in greys that fade ----
function sunText(cols, rows, ratio) {
  const cells = Array.from({ length: rows }, () => Array(cols).fill(null));
  const cx = (cols - 1) / 2,
    cy = (rows - 1) / 2,
    unit = 96 / (rows / 2); // logo units per row
  const at = (x, y) => [
    Math.round(cx + (x / unit) * ratio),
    Math.round(cy + y / unit),
  ];
  const put = (x, y, ch, c) => {
    const [a, b] = at(x, y);
    if (cells[b]?.[a] === null) cells[b][a] = [ch, c];
  };
  const seg = (px, py, ax, ay, bx, by) => {
    const t = Math.max(
      0,
      Math.min(
        1,
        ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) /
          ((bx - ax) ** 2 + (by - ay) ** 2),
      ),
    );
    return Math.hypot(px - ax - t * (bx - ax), py - ay - t * (by - ay));
  };
  for (let b = 0; b < rows; b++)
    for (let a = 0; a < cols; a++) {
      const x = ((a - cx) * unit) / ratio,
        y = (b - cy) * unit,
        r = Math.hypot(x, y);
      if (r > 52) continue;
      const face =
        Math.min(
          seg(x, y, -30, -22, -12, -8),
          seg(x, y, -30, 7, -12, -8),
          seg(x, y, 26, -17, 26, 2),
        ) < 6.2 ||
        (Math.abs(Math.hypot(x - 3, y - 4) - 27) < 4.4 && y > 21);
      cells[b][a] = face ? [" ", ""] : [r > 47 ? "+" : r > 41 ? "o" : "s", "y"];
    }
  [
    [63, 0, "o", "y"],
    [74, 0.5, "o", "o"],
    [85, 0, "+", "p"],
    [95, 0.5, ":", "v"],
    [105, 0, ".", "i"],
  ].forEach(([r, h, ch, c]) => {
    for (let k = 0; k < 28; k++) {
      const t = ((k + h) * Math.PI) / 14;
      put(r * Math.sin(t), -r * Math.cos(t), ch, c);
    }
  });
  return cells
    .map((row) =>
      row
        .map((c) =>
          c && c[0] !== " " ? `<b class="${c[1]}">${c[0]}</b>` : " ",
        )
        .join(""),
    )
    .join("\n");
}


const bar = (tabs) =>
  `<header><span class="lights"><b></b><b></b><b></b></span>${tabs.map(([t, on]) => `<span class="tab ${on ? 'on' : ''}">${t}</span>`).join('')}<span class="plus">${i('plus')}</span><nav>${['git-branch', 'container', 'play', 'bot', 'graduation-cap', 'search', 'settings-2'].map((n) => i(n, 15)).join('')}</nav></header>`;
const input = (where, text) =>
  `<div class="input"><p class="where">${where.join('<i>›</i>')}</p><p class="typed"><b class="y">❯</b> ${text}<u></u></p></div>`;
const foot = '<footer><span>Processor 34 %</span><span>Memory 9.8 of 16 GB</span><span>Disk 49 GB free</span><em>12:17</em></footer>';

const facts = [
  ['System', 'macOS 27.0'],
  ['Computer', 'MacBook Air'],
  ['Processor', 'Apple M3'],
  ['Memory', '16 GB'],
  ['Shell', 'zsh 5.9'],
  ['Up for', '3 hours, 6 minutes'],
];
const row = (a, b, c) => `<p><b>${a}</b><span>${b}</span><em>${c}</em></p>`;
const start = `${bar([['~', 1]])}<main class="start"><div class="hello"><pre class="ascii">${sunText(74, 37, 1.93)}</pre>
  <div class="facts"><h1>ada@studio</h1>${facts.map(([a, b]) => `<p><b>${a}</b>${b}</p>`).join('')}</div></div>
  <div class="go"><section><h2>Recent folders</h2>${row('weather', 'main, 2 changes', '5 min ago')}${row('my-page', 'main, all saved', 'yesterday')}${row('notes', '', 'Monday')}</section>
  <section><h2>Next lesson</h2>${row('What is inside your computer', '', '5 min')}</section></div>
  ${input(['~'], '<span class="dim">Type a command</span>')}</main>${foot}`;

const cmd = (text, side, out, note, bad) =>
  `<article class="${bad ? 'bad' : ''}"><h3><i>❯</i>${text}<em>${side}</em></h3><pre>${out}</pre>${note ? `<p class="note">${note}</p>` : ''}</article>`;
const work = `${bar([
  ['weather', 1],
  ['my-page', 0],
  ['zsh', 0],
])}<main>
  ${cmd('ls', '16:36', '<b>node_modules</b>   <b>src</b>   <b>tests</b>   README.md   package.json   tsconfig.json', 'Lists what is in this folder. Bright names are folders.')}
  ${cmd('git status --short', '16:37', ' <b>M</b> src/dates.ts\n <b>M</b> src/forecast.ts\n<b>??</b> tests/dates.test.ts', 'M means changed, ?? means that Git doesn’t know this file yet.')}
  ${cmd('npm test', '2.4 s   16:38', '✓ tests/dates.test.ts <span class="dim">(6 tests)</span>\n✓ tests/forecast.test.ts <span class="dim">(11 tests)</span>\n\n<b>17 passed</b>')}
  ${cmd('pyhton plot.py', 'failed   16:39', 'zsh: command not found: pyhton', 'A typing mistake? <button>Use python</button>', 1)}
  <div class="space"></div>
  ${input(['~/projects/weather', 'main, 2 changes', 'node 24'], '<b>python</b> plot.py --days 7')}</main>${foot.replace('12:17', '16:39')}`;

const browser = await chromium.launch({ channel: 'chrome' });
for (const [name, body, width, height] of [
  ['start', start, 1200, 780],
  ['work', work, 1200, 780],
]) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1.7 });
  await page.setContent(
    `<style>@font-face{font-family:JB;src:url(data:font/woff2;base64,${font});font-weight:100 800}${css}</style><body>${body}</body>`,
  );
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: join(here, `${name}.png`) });
  await page.close();
}
await browser.close();
