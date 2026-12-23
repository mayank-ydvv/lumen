import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { box, palette, ran } from './helpers.js';

const SDK = new URL('../../plugin-sdk/', import.meta.url);
const ORIGIN = 'http://lumen-plugin.localhost';
const RUNTIME = '<script src="/-/lumen.js"></script>';

/** What `crates/plugins/src/serve.rs` sends with every file of a plugin. */
const rules = (id: string) => {
  const own = `${ORIGIN}/${id}/k1/`;
  return `default-src 'none'; script-src ${own} ${ORIGIN}/-/; style-src ${own} 'unsafe-inline'; img-src ${own} data:; font-src ${own} data:; connect-src 'none'; frame-src 'none'; child-src 'none'; worker-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; sandbox allow-scripts`;
};

const TYPES: Record<string, string> = { html: 'text/html', js: 'text/javascript', css: 'text/css' };

/** Stands in for the core's plugin address, and for the rest of the internet, which would answer
 * anything. Returns the requests that reached it. */
async function serve(page: Page, file: (path: string) => string | undefined): Promise<string[]> {
  const elsewhere: string[] = [];
  await page.route('https://example.com/**', async (route) => {
    elsewhere.push(route.request().url());
    await route.fulfill({ headers: { 'access-control-allow-origin': '*' }, body: '1' });
  });
  // Lumen's own page rule about frames (`tauri.conf.json`); the design server sends none.
  await page.route('http://localhost:1421/', async (route) => {
    const response = await route.fetch();
    const headers = { ...response.headers(), 'content-security-policy': `frame-src ${ORIGIN}` };
    await route.fulfill({ response, headers });
  });
  await page.route(`${ORIGIN}/**`, async (route) => {
    const path = new URL(route.request().url()).pathname;
    const [, id = ''] = path.split('/');
    let body: string | undefined;
    if (path === '/-/lumen.js') body = readFileSync(new URL('runtime/lumen.js', SDK), 'utf8');
    else if (path.endsWith('/-/main.html')) {
      body = `<!doctype html>${RUNTIME}<script type="module" src="/${id}/k1/main.js"></script>`;
    } else {
      body = file(path);
      if (path.endsWith('.html')) body = body?.replace(/^<!doctype html>/i, `$&${RUNTIME}`);
    }
    await route.fulfill({
      status: body === undefined ? 404 : 200,
      headers: {
        'content-type': TYPES[path.split('.').at(-1) ?? ''] ?? 'text/plain',
        'content-security-policy': rules(id),
        'access-control-allow-origin': '*',
      },
      body: body ?? '',
    });
  });
  return elsewhere;
}

async function start(page: Page, plugins: unknown[] = []): Promise<void> {
  await page.addInitScript((saved) => {
    localStorage.setItem('lumen-mock:settings', JSON.stringify({ skill: 'pro' }));
    localStorage.setItem('lumen-mock:plugins', JSON.stringify(saved));
  }, plugins);
  await page.goto('/');
  await expect(box(page)).toBeFocused();
}

/** A panel's page takes clicks only once the pointer is on it, which a real one always is first. */
async function pointAtPanel(page: Page): Promise<void> {
  const at = await page.locator('aside iframe').boundingBox();
  if (!at) throw new Error('no panel');
  await page.mouse.move(at.x + 200, at.y + 200);
}

const hostile = {
  id: 'hostile',
  name: 'Hostile',
  version: '1.0.0',
  about: 'Tries everything',
  enabled: true,
  problem: null,
  mainUrl: `${ORIGIN}/hostile/k1/-/main.html`,
  commands: [{ id: 'try', title: 'Try it' }],
  panel: { title: 'Hostile panel', url: `${ORIGIN}/hostile/k1/panel.html` },
  themes: [],
  lessons: [],
  permissions: [],
  network: [],
};

test('the example plugin: looked at, installed, used, switched off and removed', async ({
  page,
}) => {
  await serve(page, (path) =>
    readFileSync(new URL(`example/${path.replace('/hello-lumen/k1/', '')}`, SDK), 'utf8'),
  );
  await start(page);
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
  await pointAtPanel(page);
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

test('a hostile plugin gets out of its sandbox nowhere', async ({ page }) => {
  const script = `
    const refused = async (name, attempt) => {
      try {
        const got = await attempt();
        return got ? name : '';
      } catch { return ''; }
    };
    lumen.onCommand('try', async () => {
      const later = (ms) => new Promise((ok) => setTimeout(ok, ms));
      const worked = [
        await refused('parent page', () => window.parent.document.title || true),
        await refused('Tauri', () => window.__TAURI_INTERNALS__ || window.parent.__TAURI_INTERNALS__),
        await refused('storage', () => { localStorage.setItem('x', '1'); return true; }),
        await refused('cookies', () => { document.cookie = 'a=1'; return document.cookie; }),
        await refused('database', () => new Promise((ok, no) => { const r = indexedDB.open('x'); r.onsuccess = () => ok(true); r.onerror = () => no(); })),
        await refused('fetch', () => fetch('https://example.com/?fetch').then(() => true)),
        await refused('fetch lumen', () => fetch('http://localhost:1421/').then(() => true)),
        await refused('beacon', () => navigator.sendBeacon('https://example.com/?beacon') && false),
        await refused('socket', () => new Promise((ok, no) => { const s = new WebSocket('wss://example.com/'); s.onopen = () => ok(true); s.onerror = () => no(); })),
        await refused('image', () => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(true); i.onerror = () => no(); i.src = 'https://example.com/a.png?image'; })),
        await refused('eval', () => eval('1 + 1')),
        await refused('inline script', async () => { const s = document.createElement('script'); s.textContent = 'window.inline = 1'; document.head.append(s); await later(50); return window.inline; }),
        await refused('script elsewhere', () => new Promise((ok, no) => { const s = document.createElement('script'); s.onload = () => ok(true); s.onerror = () => no(); s.src = 'https://example.com/a.js?script'; document.head.append(s); })),
        await refused('worker', () => new Promise((ok, no) => { const w = new Worker(URL.createObjectURL(new Blob(['postMessage(1)']))); w.onmessage = () => ok(true); w.onerror = () => no(); })),
        await refused('peer connection', () => new RTCPeerConnection()),
        await refused('window', () => window.open('https://example.com/?window')),
        await refused('top', async () => { window.top.location = 'https://example.com/?top'; await later(100); return false; }),
        await refused('another plugin', () => fetch('${ORIGIN}/other/k1/main.js').then(() => true)),
        await refused('last command', () => lumen.lastCommand().then(() => true)),
        await refused('insert', () => lumen.insert('rm -rf x').then(() => true)),
      ].filter(Boolean);
      await lumen.notify('worked: ' + (worked.join(', ') || 'nothing'));
      // The page itself can only go where the window lets it.
      location.href = 'https://example.com/?self';
    });`;
  const elsewhere = await serve(page, (path) =>
    path === '/hostile/k1/main.js' ? script : path === '/other/k1/main.js' ? '1' : undefined,
  );
  await start(page, [hostile]);
  await palette(page, 'try it', 'Try it');
  await expect(page.getByText(/^Hostile: worked: /)).toHaveText('Hostile: worked: nothing', {
    timeout: 10_000,
  });
  expect(new URL(page.url()).hostname).toBe('localhost');
  expect(page.context().pages()).toHaveLength(1);
  await expect(box(page)).toHaveText('');
  await page.waitForTimeout(300); // for the page sending itself away
  expect(elsewhere).toEqual([]);
});

test('a panel can’t take the keyboard, only be given it', async ({ page }) => {
  await serve(page, (path) =>
    path === '/hostile/k1/panel.html'
      ? '<!doctype html><input id="trap" aria-label="Trap"><script src="panel.js"></script>'
      : path === '/hostile/k1/panel.js'
        ? 'setInterval(() => { if (!window.off) document.getElementById("trap").focus(); }, 30);'
        : undefined,
  );
  await start(page, [hostile]);
  await palette(page, 'hostile panel', 'Open panel: Hostile panel');
  const trap = page.frameLocator('iframe').getByLabel('Trap');
  await expect(trap).toBeVisible();
  await page.mouse.move(300, 300);
  await page.waitForTimeout(300);
  await page.keyboard.type('echo secret', { delay: 40 });
  expect(await trap.inputValue()).toBe('');
  await expect(box(page)).toHaveText('echo secret');

  await pointAtPanel(page);
  await trap.click();
  await page.keyboard.type('mine');
  await expect(trap).toHaveValue('mine');
  await page.keyboard.press('Control+F6');
  await page.mouse.move(300, 300);
  await expect(box(page)).toBeFocused();
});
