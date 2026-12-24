// Draws the "Sun" redesign proposal: `node docs/design/sun/make.mjs` writes one PNG per screen.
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

// ---- the sun as characters: same rings and face as the logo, on a grid of letters ----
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

// ---- numbers and gauges made of the logo's dots ----
const DIGITS = {
  0: "0110100110011001100110010110",
  1: "0010011000100010001000100111",
  2: "0110100100010010010010001111",
  3: "1110000100010110000100011110",
  4: "1001100110011111000100010001",
  5: "1111100010001110000100011110",
  6: "0110100010001110100110010110",
  7: "1111000100010010001001000100",
  8: "0110100110010110100110010110",
  9: "0110100110010111000100010110",
};
const clock = (text) => {
  let x = 0,
    out = "";
  for (const ch of text) {
    if (ch === ":") {
      out += `<circle cx="${x + 3}" cy="17" r="2.3"/><circle cx="${x + 3}" cy="29" r="2.3"/>`;
      x += 11;
      continue;
    }
    [...DIGITS[ch]].forEach((d, k) => {
      out += `<circle cx="${x + 3 + (k % 4) * 6.4}" cy="${3 + Math.floor(k / 4) * 6.4}" r="${d === "1" ? 2.6 : 0.9}" class="${d === "1" ? "" : "off"}"/>`;
    });
    x += 31;
  }
  return `<svg class="clock" viewBox="0 0 ${x - 4} 45">${out}</svg>`;
};
const gauge = (cpu, mem, disk) => {
  let out = "";
  [
    [43, 3.5, cpu, "#ffd23f"],
    [54, 3.1, mem, "#ff8a3d"],
    [64.5, 2.5, disk, "#f0506e"],
  ].forEach(([r, d, v, c], n) => {
    for (let k = 0; k < 28; k++) {
      const t = ((k + (n % 2 ? 0.5 : 0)) * Math.PI) / 14,
        on = k < Math.round(v * 28);
      out += `<circle cx="${70 + r * Math.sin(t)}" cy="${70 - r * Math.cos(t)}" r="${on ? d : d * 0.55}" fill="${on ? c : "#34364f"}"/>`;
    }
  });
  return `<svg class="gauge" viewBox="0 0 140 140">${out}<circle cx="70" cy="70" r="33" fill="#ffd23f"/><g fill="none" stroke="#18233a" stroke-width="6.8" stroke-linecap="round" stroke-linejoin="round"><path d="M51 56l12 9-12 9"/><path d="M61 84c7 6.500 15 6.500 22-1"/></g><rect x="82.500" y="56" width="9" height="18.500" rx="2.600" fill="#18233a"/></svg>`;
};
const seeded = (s) => () => (s = (s * 16807) % 2147483647) / 2147483647;
const columns = (n, rows, colour, seed, level) => {
  const r = seeded(seed);
  let out = "",
    h = level;
  for (let x = 0; x < n; x++) {
    h = Math.max(
      0.08,
      Math.min(1, h + (r() - 0.5) * 0.42 + (level - h) * 0.25),
    );
    for (let y = 0; y < rows; y++) {
      const on = y < Math.round(h * rows);
      out += `<circle cx="${3 + x * 7}" cy="${rows * 7 - 4 - y * 7}" r="${on ? 2.3 : 0.8}" fill="${on ? colour(y / rows) : "#34364f"}"/>`;
    }
  }
  return `<svg class="cols" viewBox="0 0 ${n * 7 - 1} ${rows * 7}">${out}</svg>`;
};
const heat = (t) => (t < 0.34 ? "#ffd23f" : t < 0.67 ? "#ff8a3d" : "#f0506e");

const dash = (time) => `<aside class="dash">
  <section>${clock(time)}<p class="row"><span>Thu 24 December</span><span>up 3 h 6 min</span></p></section>
  <section class="gauges">${gauge(0.34, 0.61, 0.78)}<dl><dt class="y">Processor</dt><dd>34 %</dd><dt class="o">Memory</dt><dd>9.8 of 16 GB</dd><dt class="p">Disk</dt><dd>49 GB free</dd></dl></section>
  <section><h3>Processor, last minute</h3>${columns(30, 6, heat, 77, 0.42)}</section>
  <section><h3>Busiest programs</h3><table>${[
    ["node", "18 %"],
    ["Safari", "7 %"],
    ["Lumen", "1 %"],
    ["Music", "1 %"],
    ["zsh", "0 %"],
    ["Finder", "0 %"],
  ]
    .map(([a, b]) => `<tr><td>${a}</td><td>${b}</td></tr>`)
    .join("")}</table></section>
  <section><h3>Network<span>↓ 1.2 MB/s  ↑ 48 KB/s</span></h3>${columns(30, 13, () => "#b48cf5", 991, 0.45)}</section>
</aside>`;

const seg = (parts) =>
  `<span class="line">${parts.map(([c, t]) => `<span class="seg ${c}">${t}</span>`).join("")}</span>`;
const tiles = (names) =>
  `<div class="files"><h3>In this folder<span>a click opens it</span></h3><ul>${names.map(([n, t]) => `<li class="${t}">${i(t === "d" ? "folder" : "file-text", 24)}<span>${n}</span></li>`).join("")}</ul></div>`;
const bar = (tabs) =>
  `<header><span class="lights"><b></b><b></b><b></b></span>${tabs.map(([t, on]) => `<span class="tab ${on ? "on" : ""}">${t}${on ? i("x", 12) : ""}</span>`).join("")}<span class="plus">${i("plus")}</span><nav>${[
    ["git-branch", "Git"],
    ["container", "Docker"],
    ["play", "Scripts"],
    ["bot", "Agent"],
    ["graduation-cap", "Lessons"],
    ["search", ""],
    ["settings-2", ""],
  ]
    .map(([n, t]) => `<span>${i(n)}${t}</span>`)
    .join("")}</nav></header>`;
const input = (parts, text, clockText) =>
  `<div class="input">${seg(parts)}<span class="typed">${text}<i></i></span><span class="when">${clockText}</span></div>`;

const facts = [
  ["System", "macOS 27.0 arm64"],
  ["Computer", "MacBook Air, 2024"],
  ["Up for", "3 hours, 6 minutes"],
  ["Shell", "zsh 5.9"],
  ["Terminal", "Lumen 0.1.0"],
  ["Screen", "2560 × 1664"],
  ["Processor", "Apple M3 (8)"],
  ["Memory", "9.8 GB of 16 GB"],
  ["Disk", "49 GB of 228 GB free"],
];
const swatch = [
  "#26283f",
  "#f0506e",
  "#7ddb8f",
  "#ffd23f",
  "#6f9bff",
  "#b48cf5",
  "#5fd4e0",
  "#f4ecd8",
]
  .map((c) => `<i style="background:${c}"></i>`)
  .join("");
const start = `${bar([["~", 1]])}<div class="body">${dash("12:17")}<main><div class="term start">
  <div class="hello"><pre class="ascii">${sunText(62, 31, 1.93)}</pre><div class="facts"><h1><b>ada</b>@<b>studio</b></h1><hr>${facts.map(([a, b]) => `<p><b>${a}</b>${b}</p>`).join("")}<div class="swatch">${swatch}</div></div></div>
  <div class="go"><section><h2>Open a recent folder</h2>${[
    ["weather", "main, 2 changes", "5 min ago"],
    ["my-page", "main, all saved", "yesterday"],
    ["notes", "", "Monday"],
  ]
    .map(
      (r) =>
        `<p>${i("folder")}<b>${r[0]}</b><span>${r[1]}</span><em>${r[2]}</em></p>`,
    )
    .join("")}</section>
  <section><h2>Your next lesson</h2><p class="lesson">${i("graduation-cap")}<b>What is inside your computer</b></p><p class="about">Processor, memory and disk, and what yours has. 5 minutes.</p><button>Start lesson</button></section></div>
  ${input([["sun", `${i("folder", 13)} ~`]], "<u>Type a command</u>", "12:17")}
  </div>${tiles([
    ["Desktop", "d"],
    ["Documents", "d"],
    ["Downloads", "d"],
    ["Movies", "d"],
    ["Music", "d"],
    ["Pictures", "d"],
    ["projects", "d"],
    ["notes.txt", "f"],
  ])}</main></div>`;

const cmd = (n, text, ok, time, out, note) =>
  `<article class="${ok ? "" : "bad"}"><div class="head"><span class="seg ${ok ? "sun" : "pink"}">${n}</span><b>${text}</b><em>${ok ? "✓" : "✗ 127"}  ${time}</em></div><pre>${out}</pre>${note ? `<aside class="note">${note}</aside>` : ""}</article>`;
const work = `${bar([
  ["weather", 1],
  ["my-page", 0],
  ["zsh", 0],
])}<div class="body">${dash("16:39")}<main><div class="term">
  ${cmd(12, "ls", 1, "16:36", '<b class="bl">node_modules</b>   <b class="bl">src</b>   <b class="bl">tests</b>   README.md   package.json   tsconfig.json', "<b>ls</b> lists what is in this folder. Blue names are folders.")}
  ${cmd(13, "git status --short", 1, "16:37", ' <b class="r">M</b> src/dates.ts\n <b class="r">M</b> src/forecast.ts\n<b class="g">??</b> tests/dates.test.ts', "<b>M</b> means changed, <b>??</b> means that Git doesn’t know this file yet.")}
  ${cmd(14, "npm test", 1, "2.4 s  16:38", '<b class="g">✓</b> tests/dates.test.ts <b class="dim">(6 tests)</b>\n<b class="g">✓</b> tests/forecast.test.ts <b class="dim">(11 tests)</b>\n\n<b class="dim">Tests</b>  <b class="g">17 passed</b> <b class="dim">(17)</b>')}
  ${cmd(15, "pyhton plot.py", 0, "16:39", "zsh: command not found: pyhton", `A typing mistake? <button>Use python</button>`)}
  <div class="space"></div>
  ${input(
    [
      ["sun", `${i("folder", 13)} ~/projects/weather`],
      ["orange", `${i("git-branch", 13)} main ±2`],
      ["pink", "node 24"],
    ],
    '<b class="y">python</b> plot.py <b class="bl">--days</b> 7',
    "16:39",
  )}
  </div>${tiles([
    ["node_modules", "d"],
    ["src", "d"],
    ["tests", "d"],
    ["package.json", "f"],
    ["plot.py", "f"],
    ["README.md", "f"],
    ["tsconfig.json", "f"],
  ])}</main></div>`;

const browser = await chromium.launch({ channel: "chrome" });
for (const [name, body, width, height] of [
  ["start", start, 1440, 900],
  ["work", work, 1440, 900],
  ["work-small", work, 860, 620],
]) {
  const page = await browser.newPage({
    viewport: { width, height },
    deviceScaleFactor: 1.5,
  });
  await page.setContent(
    `<style>@font-face{font-family:JB;src:url(data:font/woff2;base64,${font});font-weight:100 800}${css}</style><body>${body}</body>`,
  );
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: join(here, `${name}.png`) });
  await page.close();
}
await browser.close();
