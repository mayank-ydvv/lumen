// Draws the redesign proposals: `node docs/design/redesign/make.mjs` writes mockup.html and one PNG per screen.
// Pictures only; nothing here is part of the app.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '../../..');
const { chromium } = createRequire(join(root, 'tests/e2e/package.json'))('@playwright/test');

const icons = {};
const names =
  'folder git-branch rotate-ccw-clock container graduation-cap bot settings-2 copy rotate-cw house lightbulb play search files server corner-down-left circle-check circle-x plus square-terminal'.split(
    ' ',
  );
for (const n of names) {
  const { node } = (
    await import(join(root, 'ui/node_modules/lucide-react/dist/esm/icons', `${n}.mjs`))
  ).__iconData;
  icons[n] = node
    .map(
      ([tag, a]) =>
        `<${tag} ${Object.entries(a)
          .filter(([k]) => k !== 'key')
          .map(([k, v]) => `${k}="${v}"`)
          .join(' ')}/>`,
    )
    .join('');
}
const i = (n, s = 16) =>
  `<svg class="i" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${icons[n]}</svg>`;
const lights = '<span class="lights"><b></b><b></b><b></b></span>';

// ---- the same work in every direction, so only the design differs ----
const out = {
  status: `<span class="dim">Changes to be committed:</span>
  <span class="ok">modified:   src/forecast.ts</span>
  <span class="ok">modified:   src/dates.ts</span>
<span class="dim">Untracked files:</span>
  <span class="bad">src/dates.test.ts</span>`,
  test: `<span class="tagbad"> FAIL </span> src/dates.test.ts
<span class="bad">Error: Cannot find module 'date-fns'</span>
  <span class="dim">imported from src/dates.ts:1</span>

Tests  <span class="bad">1 failed</span>, <span class="ok">14 passed</span>`,
  install: `added <span class="ok">1 package</span> in 2s`,
  pass: `<span class="tagok"> PASS </span> src/forecast.test.ts
<span class="tagok"> PASS </span> src/dates.test.ts

Tests  <span class="ok">22 passed</span>`,
};
const cmd = {
  status: '<i>git</i> status',
  test: '<i>npm</i> test',
  install: '<i>npm</i> install <u>date-fns</u>',
  commit: `<i>git</i> commit <em>-m</em> <s>"Fix forecast dates"</s>`,
};

// ==== A: Lamp ====
const aSide = (on) => {
  const nav = [
    ['house', 'Home'],
    ['square-terminal', 'Terminal'],
    ['files', 'Files'],
    ['rotate-ccw-clock', 'History'],
    ['git-branch', 'Git', '3'],
    ['container', 'Docker', '2'],
    ['play', 'Scripts'],
    ['bot', 'Agent'],
    ['graduation-cap', 'Lessons'],
  ];
  return `<aside>${lights}<nav>${nav
    .map(
      ([ic, n, c]) =>
        `<a class="${n === on ? 'on' : ''}">${i(ic, 17)}<span>${n}</span>${c ? `<small>${c}</small>` : ''}</a>`,
    )
    .join(
      '',
    )}</nav><div class="foot"><a>${i('settings-2', 17)}<span>Settings</span></a></div></aside>`;
};
const aBar = (inner, chips, below) =>
  `<div class="lamp"><div class="bar"><div class="chips">${chips}</div><div class="line">${inner}<button class="run">Run ${i('corner-down-left', 14)}</button></div></div>${below}</div>`;
const chipsProj = `<span>${i('folder', 14)}weather-app</span><span>${i('git-branch', 14)}main <b>3 changes</b></span><span>node 24.19</span>`;
const aCard = (state, c, t, body, extra = '') =>
  `<article class="${state}"><header>${i(state === 'no' ? 'circle-x' : 'circle-check', 17)}<code>${c}</code><time>${t}</time><span class="acts"><button>${i('copy', 14)}Copy</button><button>${i('rotate-cw', 14)}Re-run</button><button>${i('lightbulb', 14)}Explain</button></span></header><pre>${body}</pre>${extra}</article>`;

const a1 = `<section class="win A" id="a-start">${aSide('Home')}<main>
<div class="home"><h1>Pick up where you left off</h1>
<div class="folders">
<a><span class="fi">${i('folder', 20)}</span><b>weather-app</b><span>main, 3 changes</span><time>Today, 14:20</time></a>
<a><span class="fi">${i('folder', 20)}</span><b>portfolio-site</b><span>redesign, no changes</span><time>Yesterday</time></a>
<a><span class="fi">${i('folder', 20)}</span><b>algorithms-hw</b><span>Not a Git project</span><time>Monday</time></a>
</div>
<div class="two"><div class="lesson"><h2>${i('graduation-cap', 18)}Pipes and filters</h2><p>Next: send the result of one command into another.</p><div class="prog"><i style="width:50%"></i></div><div class="row"><span>Step 4 of 8</span><button>Continue lesson</button></div></div>
<ul class="do"><li>${i('folder', 17)}<span>Open a folder</span><kbd>⌘O</kbd></li><li>${i('server', 17)}<span>Connect to a server</span><kbd>⇧⌘K</kbd></li><li>${i('rotate-ccw-clock', 17)}<span>Search old commands</span><kbd>⇧⌘H</kbd></li><li>${i('search', 17)}<span>Everything Lumen can do</span><kbd>⌘K</kbd></li></ul></div></div>
${aBar('<span class="ph"><span class="caret"></span>Type a command, or say what you want to do</span>', `<span>${i('folder', 14)}Home folder</span>`, '')}
</main></section>`;

const a2 = `<section class="win A" id="a-work">${aSide('Terminal')}<main>
<div class="tabs"><a class="on">weather-app</a><a>portfolio-site</a><button aria-label="New tab">${i('plus', 16)}</button></div>
<div class="stream">
${aCard('yes', cmd.status, '0.1 s', out.status)}
${aCard('no', cmd.test, '3.2 s', out.test, `<div class="help">${i('lightbulb', 17)}<p><b>A package is missing.</b> The code uses <span style="white-space:nowrap">date-fns</span>, but it isn't installed here.</p><button>Use <code>npm install date-fns</code></button></div>`)}
</div>
${aBar(`<code>${cmd.commit}<span class="caret"></span></code>`, chipsProj, `<div class="parts"><span><code>git commit</code>save a snapshot of your staged changes</span><span><code>-m</code>with this message</span></div>`)}
</main></section>`;

// ==== B: Notebook ====
const bTop = `<div class="top">${lights}<div class="tabs"><a class="on">weather-app</a><a>portfolio-site</a><button aria-label="New tab">${i('plus', 16)}</button></div><div class="tools"><a>${i('git-branch', 16)}Git<small>3</small></a><a>${i('container', 16)}Docker</a><a>${i('play', 16)}Scripts</a><a>${i('bot', 16)}Agent</a><a>${i('graduation-cap', 16)}Lessons</a></div></div>`;
const cell = (n, st, c, t, body, note) =>
  `<div class="cell ${st}"><span class="n">${n}</span><div><header><code>${c}</code><time>${t}</time></header><pre>${body}</pre></div><aside>${note}</aside></div>`;
const b2 = `<section class="win B" id="b-work">${bTop}<div class="page">
${cell(1, 'yes', cmd.status, '0.1 s', out.status, `<p>Shows what changed since your last commit. <mark>Green files</mark> go into your next commit. The red one is new and stays out.</p>`)}
${cell(2, 'no', cmd.test, 'Failed after 3.2 s', out.test, `<p><mark>A package is missing.</mark> The code uses <span style="white-space:nowrap">date-fns</span>, but it isn't installed here.</p><button>Use this fix</button>`)}
${cell(3, 'yes', cmd.install, '2.1 s', out.install, `<p>Downloads date-fns and adds it to this project's <mark>package.json</mark>.</p>`)}
<div class="cell now"><span class="n">4</span><div><div class="edit"><code>${cmd.commit}<span class="caret"></span></code><button>Run ${i('corner-down-left', 14)}</button></div><div class="where"><span>${i('folder', 14)}weather-app</span><span>${i('git-branch', 14)}main, 3 changes</span><span>node 24.19</span></div></div><aside><p><b>git commit</b> saves a snapshot of your staged changes. <b>-m</b> adds your message to it.</p></aside></div>
</div></section>`;
const b1 = `<section class="win B" id="b-start">${bTop.replace('<a class="on">weather-app</a><a>portfolio-site</a>', '<a class="on">New page</a>')}<div class="page start"><div class="cell now"><span class="n">1</span><div><div class="edit"><span class="ph"><span class="caret"></span>Type a command, or say what you want to do</span><button>Run ${i('corner-down-left', 14)}</button></div><div class="where"><span>${i('folder', 14)}Home folder</span></div></div><aside><p>Commands you run stay on this page, with their results below them.</p></aside></div>
<div class="cell"><span class="n"></span><div><h2>Open a recent folder</h2><table><tr><td>${i('folder', 17)}<b>weather-app</b></td><td>main, 3 changes</td><td>Today, 14:20</td></tr><tr><td>${i('folder', 17)}<b>portfolio-site</b></td><td>redesign, no changes</td><td>Yesterday</td></tr><tr><td>${i('folder', 17)}<b>algorithms-hw</b></td><td>Not a Git project</td><td>Monday</td></tr></table>
<h2>Try one of these</h2><table class="try"><tr><td><code><i>ls</i></code></td><td>List the files in this folder</td></tr><tr><td><code><i>cd</i> Documents</code></td><td>Go into the Documents folder</td></tr><tr><td><code><i>open</i> .</code></td><td>Show this folder in Finder</td></tr></table></div>
<aside><h2>${i('graduation-cap', 17)}Your lesson</h2><p><b>Pipes and filters</b><br>Step 4 of 8. Next: send the result of one command into another.</p><button>Continue lesson</button></aside></div></div></section>`;

// ==== C: Control room ====
const cRail = (on) =>
  `<aside class="rail">${lights}${[
    ['house', 'Home'],
    ['square-terminal', 'Runs'],
    ['files', 'Files'],
    ['container', 'Docker'],
    ['play', 'Scripts'],
    ['bot', 'Agent'],
    ['graduation-cap', 'Lessons'],
    ['settings-2', 'Settings'],
  ]
    .map(([ic, n]) => `<a class="${n === on ? 'on' : ''}">${i(ic, 19)}<span>${n}</span></a>`)
    .join('')}</aside>`;
const run = (st, c, w, t, on) =>
  `<li class="${st} ${on ? 'on' : ''}"><code>${c}</code><span>${w}</span><time>${t}</time></li>`;
const cBar = (inner, w) =>
  `<div class="cbar"><span class="w">${w}</span><div>${inner}</div><button>Run ${i('corner-down-left', 14)}</button></div>`;
const c2 = `<section class="win C" id="c-work">${cRail('Runs')}<div class="list"><div class="find">${i('search', 15)}<span>Search runs and output</span></div><div class="filt"><a class="on">All</a><a>Failed <b>2</b></a><a>Running <b>1</b></a></div><ul>
${run('no', cmd.test, 'weather-app', '3.2 s', 1)}${run('go', '<i>npm</i> run dev', 'weather-app', '12 min')}${run('yes', cmd.status, 'weather-app', '0.1 s')}${run('yes', '<i>git</i> pull', 'weather-app', '1.4 s')}${run('yes', '<i>npm</i> run build', 'portfolio-site', '8.9 s')}${run('no', '<i>python3</i> sort.py', 'algorithms-hw', '0.3 s')}${run('yes', '<i>ls</i> <em>-la</em>', 'algorithms-hw', '0.1 s')}</ul></div>
<div class="mid"><div class="detail"><header><div><code>${cmd.test}</code><p><b>Failed</b> after 3.2 s in weather-app</p></div><span class="acts"><button>${i('copy', 14)}Copy</button><button>${i('rotate-cw', 14)}Re-run</button></span></header><pre>${out.test}</pre>
<div class="help"><p><b>A package is missing.</b> The code uses <span style="white-space:nowrap">date-fns</span>, but it isn't installed here.</p><button>Use <code>npm install date-fns</code></button></div></div>
${cBar(`<code>${cmd.commit}<span class="caret"></span></code>`, 'weather-app')}</div>
<div class="git"><h2>${i('git-branch', 16)}main</h2><h3>Staged</h3><p class="f"><b>M</b>src/forecast.ts</p><h3>Not staged</h3><p class="f"><b>M</b>src/dates.ts</p><p class="f new"><b>A</b>src/dates.test.ts</p><div class="msg">Fix forecast dates</div><button>Commit 1 file</button></div></section>`;
const c1 = `<section class="win C" id="c-start">${cRail('Home')}<div class="dash">
<div class="pane big"><h2>Projects</h2><table><tr><td><b>weather-app</b></td><td>main</td><td class="warn">3 changes</td><td>Tests failing</td></tr><tr><td><b>portfolio-site</b></td><td>redesign</td><td>No changes</td><td>Built yesterday</td></tr><tr><td><b>algorithms-hw</b></td><td>No Git</td><td></td><td>Opened Monday</td></tr></table></div>
<div class="pane"><h2>Running now</h2><ul><li class="go"><code><i>npm</i> run dev</code><time>12 min</time></li><li class="go"><code>postgres:17</code><time>3 h</time></li><li class="go"><code>redis:8</code><time>3 h</time></li></ul></div>
<div class="pane"><h2>Failed recently</h2><ul><li class="no"><code><i>npm</i> test</code><time>14:20</time></li><li class="no"><code><i>python3</i> sort.py</code><time>Mon</time></li></ul></div>
<div class="pane"><h2>Lesson</h2><p><b>Pipes and filters</b><br>Step 4 of 8</p><button>Continue lesson</button></div>
<div class="pane"><h2>Servers</h2><ul><li><code>staging</code><time>Connect</time></li><li><code>school-lab</code><time>Connect</time></li></ul></div>
${cBar('<span class="ph"><span class="caret"></span>Type a command, or say what you want to do</span>', 'Home folder')}</div></section>`;

const css = readFileSync(join(here, 'mockup.css'), 'utf8');
writeFileSync(
  join(here, 'mockup.html'),
  `<!doctype html><html lang="en"><meta charset="utf-8"><title>Lumen redesign proposals</title><style>${css}</style><body>${a1}${a2}${b1}${b2}${c1}${c2}</body></html>\n`,
);

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({
  viewport: { width: 1320, height: 900 },
  deviceScaleFactor: 1.5,
});
await page.goto(`file://${join(here, 'mockup.html')}`);
await page.evaluate(() => document.fonts.ready);
// Anything wider or taller than its window would be cut off in the picture.
console.log(
  await page.evaluate(() =>
    [...document.querySelectorAll('.win *')]
      .filter((e) => {
        const r = e.getBoundingClientRect(),
          w = e.closest('.win').getBoundingClientRect();
        return (
          r.right > w.right + 1 ||
          r.bottom > w.bottom + 1 ||
          (e.scrollWidth > e.clientWidth + 1 &&
            e.clientWidth &&
            getComputedStyle(e).display !== 'inline')
        );
      })
      .map(
        (e) =>
          `${e.closest('.win').id} ${e.tagName}.${e.className} "${e.textContent.slice(0, 30)}"`,
      ),
  ),
);
for (const id of ['a-start', 'a-work', 'b-start', 'b-work', 'c-start', 'c-work'])
  await page.locator(`#${id}`).screenshot({ path: join(here, `${id}.png`), omitBackground: true });
await browser.close();
