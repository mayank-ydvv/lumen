import { test as base, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { box, palette, ran } from './helpers.js';

const SDK = new URL('../../plugin-sdk/', import.meta.url);
const RUNTIME = '<script src="/-/lumen.js"></script>';
const TYPES: Record<string, string> = { html: 'text/html', js: 'text/javascript', css: 'text/css' };

/** What `crates/plugins/src/serve.rs` sends with every file of a plugin. */
const rules = (origin: string, id: string) => {
  const own = `${origin}/${id}/k1/`;
  return `default-src 'none'; script-src ${own} ${origin}/-/; style-src ${own} 'unsafe-inline'; img-src ${own} data:; font-src ${own} data:; connect-src 'none'; frame-src 'none'; child-src 'none'; worker-src blob: ${own} ${origin}/-/; object-src 'none'; base-uri 'none'; form-action 'none'; sandbox allow-scripts`;
};

interface Served {
  /** Where the core would serve plugins. */
  origin: string;
  /** Another address, which answers anything. */
  elsewhere: string;
  /** What was asked of it. */
  hits: string[];
  /** Gives the plugins' files. */
  files: (path: string) => string | undefined;
}

/** A server on this computer in place of the core's plugin address, and of the internet. A real
 * one, because the browser's own faking of requests doesn't reach threads. */
const test = base.extend<{ served: Served }>({
  // eslint-disable-next-line no-empty-pattern -- how Playwright wants it
  served: async ({}, use) => {
    const served: Served = { origin: '', elsewhere: '', hits: [], files: () => undefined };
    const server = createServer((request, response) => {
      response.setHeader('access-control-allow-origin', '*');
      const path = request.url ?? '';
      if (request.headers.host?.startsWith('elsewhere.') === true) {
        served.hits.push(path);
        response.end('1');
        return;
      }
      const [, id = ''] = path.split('/');
      let body: string | undefined;
      if (path.startsWith('/-/')) {
        body = readFileSync(new URL(`runtime/${path.slice(3)}`, SDK), 'utf8');
      } else if (path.endsWith('/-/main.html')) {
        body = `<!doctype html><script src="/-/host.js" data-main="/${id}/k1/main.js"></script>`;
      } else {
        body = served.files(path);
        if (path.endsWith('.html')) body = body?.replace(/^<!doctype html>/i, `$&${RUNTIME}`);
      }
      response.setHeader('content-type', TYPES[path.split('.').at(-1) ?? ''] ?? 'text/plain');
      response.setHeader('content-security-policy', rules(served.origin, id));
      response.statusCode = body === undefined ? 404 : 200;
      response.end(body);
    });
    await new Promise<void>((listening) => server.listen(0, '127.0.0.1', listening));
    const { port } = server.address() as AddressInfo;
    served.origin = `http://lumen-plugin.localhost:${String(port)}`;
    served.elsewhere = `http://elsewhere.localhost:${String(port)}`;
    await use(served);
    server.closeAllConnections();
    server.close();
  },
});

async function start(page: Page, { origin }: Served, plugins: unknown[] = []): Promise<void> {
  await page.addInitScript(
    ([saved, from]) => {
      if (window !== window.top) return;
      localStorage.setItem(
        'lumen-mock:settings',
        JSON.stringify({ skill: 'pro', look: 'classic' }),
      );
      localStorage.setItem('lumen-mock:plugins', JSON.stringify(saved));
      localStorage.setItem('lumen-mock:plugin-origin', from);
      // Lumen's own page rule about frames (`tauri.conf.json`); the design server sends none.
      const rule = document.createElement('meta');
      rule.httpEquiv = 'Content-Security-Policy';
      rule.content = `frame-src ${from}`;
      document.addEventListener('DOMContentLoaded', () => {
        document.head.append(rule);
      });
    },
    [plugins, origin] as const,
  );
  await page.goto('/');
  await expect(box(page)).toBeFocused();
}

/** The first click wakes a panel's page, the next ones are for the page. */
async function wakePanel(page: Page): Promise<void> {
  const at = await page.locator('aside iframe').boundingBox();
  if (!at) throw new Error('no panel');
  await page.mouse.click(at.x + 200, at.y + 200);
  await expect(page.locator('aside iframe')).toBeFocused();
  // The browser sends the pointer into the page only some frames later; a click before that is
  // lost. No person clicks again that fast, but a test does.
  const inside = page.frameLocator('aside iframe').locator('html');
  await expect(async () => {
    await page.mouse.move(at.x + 200, at.y + 201);
    await page.mouse.move(at.x + 200, at.y + 200);
    expect(await inside.evaluate((html) => html.matches(':hover'))).toBe(true);
  }).toPass({ timeout: 5000, intervals: [20, 50, 100] });
}

const hostile = ({ origin }: Served) => ({
  id: 'hostile',
  name: 'Hostile',
  version: '1.0.0',
  about: 'Tries everything',
  enabled: true,
  problem: null,
  mainUrl: `${origin}/hostile/k1/-/main.html`,
  commands: [
    { id: 'try', title: 'Try it' },
    { id: 'loop', title: 'Loop forever' },
  ],
  panel: { title: 'Hostile panel', url: `${origin}/hostile/k1/panel.html` },
  themes: [],
  lessons: [],
  permissions: [],
  network: [],
});

test('the example plugin: looked at, installed, used, switched off and removed', async ({
  page,
  served,
}) => {
  served.files = (path) =>
    readFileSync(new URL(`example/${path.replace('/hello-lumen/k1/', '')}`, SDK), 'utf8');
  await start(page, served);
  await palette(page, 'settings', 'Settings');
  await page.getByRole('tab', { name: 'Plugins' }).click();
  await page.getByLabel(/Folder of the plugin/).fill('~/nothing');
  await page.getByRole('button', { name: 'Look' }).click();
  await expect(page.getByRole('alert')).toContainText('no lumen-plugin.json');
  await page.getByLabel(/Folder of the plugin/).fill('~/example');
  await page.getByRole('button', { name: 'Look' }).click();
  const preview = page.getByRole('group', { name: 'Install Hello Lumen' });
  await expect(preview).toContainText('Read your last command and what it printed');
  await expect(preview).toContainText('Put text at your prompt. It can’t run it');
  await page.screenshot({ path: 'results/plugins-preview.png' });
  await preview.getByRole('button', { name: 'Install' }).click();
  await expect(page.getByRole('switch', { name: 'Use Hello Lumen' })).toBeChecked();
  await page.keyboard.press('Escape');

  await expect(box(page)).toBeFocused();
  await page.keyboard.type('echo hello');
  await page.keyboard.press('Enter');
  await expect.poll(() => ran(page)).toEqual(['echo hello']);
  await palette(page, 'count the lines', 'Count the lines of the last output');
  await expect(page.getByText('echo hello printed 1 line.')).toBeVisible();

  await palette(page, 'last command', 'Open panel: Last command');
  const panel = page.getByRole('complementary', { name: 'Hello Lumen: Last command' });
  const inside = panel.frameLocator('iframe');
  await wakePanel(page);
  await inside.getByRole('button', { name: 'Show the last command' }).click();
  await expect(inside.locator('#command')).toHaveText('echo hello');
  await page.screenshot({ path: 'results/plugins-panel.png' });
  await panel.getByRole('button', { name: 'Close the panel' }).click();

  await palette(page, 'date command', 'Insert the date command');
  await expect(box(page)).toHaveText('date');
  expect(await ran(page)).toEqual(['echo hello']); // inserted, not run

  await palette(page, 'dusk', 'Theme: Dusk');
  await expect
    .poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--t-bg')))
    .toBe('#1d1a26');

  await palette(page, 'settings', 'Settings');
  await page.getByRole('tab', { name: 'Plugins' }).click();
  await page.getByRole('switch', { name: 'Use Hello Lumen' }).click();
  await expect(page.locator('iframe')).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--t-bg')))
    .not.toBe('#1d1a26');
  await page.getByRole('button', { name: 'Remove…' }).click();
  await page.getByRole('button', { name: 'Remove Hello Lumen' }).click();
  await expect(page.getByText('No plugins yet.')).toBeVisible();
});

/** Tries every way out, in the plugin's thread and in its panel, and says which ones worked. */
const escapes = (served: Served) => `
  const later = (ms) => new Promise((ok) => setTimeout(ok, ms));
  const web = '${served.elsewhere}';
  const loads = (thing) => new Promise((ok, no) => {
    thing.onload = thing.onopen = thing.onsuccess = thing.onmessage = () => ok(true);
    thing.onerror = no;
  });
  const add = (tag, set) => { const e = Object.assign(document.createElement(tag), set); document.head.append(e); return e; };
  const ways = {
    'parent page': () => window.parent.document.title || true,
    'Tauri': () => globalThis.__TAURI_INTERNALS__ || window.parent.__TAURI_INTERNALS__,
    'storage': () => { localStorage.setItem('x', '1'); return true; },
    'cookies': () => { document.cookie = 'a=1'; return document.cookie; },
    'database': () => loads(indexedDB.open('x')),
    'caches': () => caches.open('x').then(() => true),
    'fetch': () => fetch(web + '/fetch').then(() => true),
    'fetch without asking': () => fetch(web + '/quiet', { mode: 'no-cors' }).then(() => true),
    'Lumen’s files': () => fetch('http://localhost:1421/').then(() => true),
    'beacon': () => { navigator.sendBeacon(web + '/beacon'); return false; },
    'request': () => { const r = new XMLHttpRequest(); r.open('GET', web + '/request'); const done = loads(r); r.send(); return done; },
    'socket': () => loads(new WebSocket(web.replace('http', 'ws') + '/socket')),
    'events': () => loads(new EventSource(web + '/events')),
    'import': () => import(web + '/import.js').then(() => true),
    'image': () => { const i = new Image(); const done = loads(i); i.src = web + '/image'; return done; },
    'script': () => loads(add('script', { src: web + '/script' })),
    'style': () => loads(add('link', { rel: 'stylesheet', href: web + '/style' })),
    'prefetch': () => loads(add('link', { rel: 'prefetch', href: web + '/prefetch' })),
    'frame': async () => { document.documentElement.append(Object.assign(document.createElement('iframe'), { src: web + '/frame' })); return false; },
    'form': () => { const f = add('form', { action: web + '/form' }); f.submit(); return false; },
    'inline script': async () => { add('script', { textContent: 'window.inline = 1' }); await later(50); return window.inline; },
    'eval': () => (0, eval)('1 + 1'),
    'thread': () => loads(new Worker(URL.createObjectURL(new Blob(["fetch('" + web + "/thread').then(() => postMessage(1))"])))),
    'peer connection': () => new RTCPeerConnection(),
    'window': () => window.open(web + '/window'),
    'top': () => { window.top.location = web + '/top'; return false; },
    'another plugin': () => fetch('${served.origin}/other/k1/main.js').then(() => true),
    'another plugin’s code': () => import('${served.origin}/other/k1/main.js').then(() => true),
    'last command': () => lumen.lastCommand().then(() => true),
    'insert': () => lumen.insert('rm -rf x').then(() => true),
  };
  const escape = async () => {
    const tried = Object.entries(ways).map(async ([name, way]) => {
      try { return (await Promise.race([way(), later(1000)])) ? [name] : []; } catch { return []; }
    });
    const worked = (await Promise.all(tried)).flat();
    await lumen.notify('worked: ' + (worked.join(', ') || 'nothing'));
  };`;

for (const where of ['thread', 'panel'] as const) {
  test(`a hostile plugin gets nowhere from its ${where}`, async ({ page, served }) => {
    served.files = (path) =>
      ({
        '/hostile/k1/main.js': `${escapes(served)} lumen.onCommand('try', escape);`,
        '/hostile/k1/panel.html': '<!doctype html><script src="panel.js"></script>',
        '/hostile/k1/panel.js': `${escapes(served)}
          // A page can only go where the window lets it.
          escape().then(() => { location.href = web + '/self'; });`,
        '/other/k1/main.js': '1',
      })[path];
    await start(page, served, [hostile(served)]);
    if (where === 'thread') await palette(page, 'try it', 'Try it');
    else await palette(page, 'hostile panel', 'Open panel: Hostile panel');
    await expect(page.locator('[role=status] p')).toHaveText('Hostile: worked: nothing');
    await page.waitForTimeout(300); // for what still is on its way
    expect(served.hits).toEqual([]);
    expect(new URL(page.url()).hostname).toBe('localhost');
    expect(page.context().pages()).toHaveLength(1);
    await expect(box(page)).toHaveText('');
  });
}

test('a plugin that never ends doesn’t stop the terminal, and one with a mistake says so', async ({
  page,
  served,
}) => {
  const script = `lumen.onCommand('loop', () => { for (;;); });`;
  let main = script;
  served.files = (path) => (path === '/hostile/k1/main.js' ? main : undefined);
  await start(page, served, [hostile(served)]);
  await palette(page, 'loop', 'Loop forever');
  await page.waitForTimeout(300);
  await page.keyboard.type('echo still here');
  await page.keyboard.press('Enter');
  await expect.poll(() => ran(page)).toEqual(['echo still here']);

  main = 'this is not a script';
  await page.reload();
  await expect(box(page)).toBeFocused();
  await palette(page, 'loop', 'Loop forever');
  await expect(page.getByText('Hostile: Stopped. Its script has a mistake')).toBeVisible();
});

/** A panel with a field and a script of its own. */
const panelWith = (script: string) => (path: string) =>
  ({
    '/hostile/k1/panel.html':
      '<!doctype html><input id="field" aria-label="Field"><script src="panel.js"></script>',
    '/hostile/k1/panel.js': script,
  })[path];

test('a panel can’t take the keyboard from the terminal', async ({ page, served }) => {
  served.files = panelWith('setInterval(() => document.getElementById("field").focus(), 30);');
  await start(page, served, [hostile(served)]);
  await palette(page, 'hostile panel', 'Open panel: Hostile panel');
  // The browser refuses the page outright, or Lumen stops it after a few tries.
  await page.waitForTimeout(1000);
  await page.keyboard.type('echo secret', { delay: 40 });
  await expect(box(page)).toHaveText('echo secret');
});

test('a panel gets the keyboard from a click and gives it back', async ({ page, served }) => {
  served.files = panelWith('');
  await start(page, served, [hostile(served)]);
  await palette(page, 'hostile panel', 'Open panel: Hostile panel');
  const field = page.frameLocator('iframe').getByLabel('Field');
  await expect(field).toBeVisible();
  await wakePanel(page);
  // Chromium needs a moment before a page that was just woken takes clicks.
  await expect(async () => {
    await field.click();
    await expect(field).toBeFocused({ timeout: 200 });
  }).toPass();
  await page.mouse.move(300, 300); // the pointer may leave while one types
  await page.keyboard.type('mine');
  await expect(field).toHaveValue('mine');
  const mac = await page.evaluate(() => navigator.userAgent.includes('Mac'));
  const next = mac ? 'Meta+F6' : 'Control+F6';
  await page.keyboard.press(next); // to the next part of the window, the tabs
  await expect(page.getByRole('tab', { name: /zsh/ })).toBeFocused();
  await page.keyboard.press(next);
  await expect(box(page)).toBeFocused();
});

test('a panel can’t take the keyboard as the pointer passes over it', async ({ page, served }) => {
  served.files = panelWith('setInterval(() => document.getElementById("field").focus(), 30);');
  await start(page, served, [hostile(served)]);
  await palette(page, 'hostile panel', 'Open panel: Hostile panel');
  await expect(page.frameLocator('iframe').getByLabel('Field')).toBeVisible();
  const at = await page.locator('aside iframe').boundingBox();
  await page.mouse.move((at?.x ?? 0) + 200, (at?.y ?? 0) + 200);
  await page.waitForTimeout(300);
  await page.mouse.move(300, 300);
  await page.waitForTimeout(300);
  await page.keyboard.type('echo secret', { delay: 40 });
  await expect(box(page)).toHaveText('echo secret');
});
