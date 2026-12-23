import { expect, test, type Page } from '@playwright/test';
import { at, median, report } from '../../perf/gate.mjs';
import { box, ran } from '../helpers.js';

const KEYS = 120;

async function start(page: Page, settings: object): Promise<void> {
  await page.addInitScript(
    (saved) => {
      localStorage.setItem('lumen-mock:settings', JSON.stringify({ skill: 'pro', ...saved }));
      // Without WebGL, xterm.js draws with elements, whose changes a test can see.
      const context = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (
        this: HTMLCanvasElement,
        ...args: unknown[]
      ) {
        return args[0] === 'webgl2' ? null : Reflect.apply(context, this, args);
      } as typeof context;
    },
    { ...settings, ...OVERRIDES },
  );
  await page.goto('/');
}

/** For comparing looks and levels: `LUMEN_PERF_SETTINGS='{"look":"classic"}' pnpm perf:ui`. */
const OVERRIDES = JSON.parse(process.env.LUMEN_PERF_SETTINGS ?? '{}') as object;

/** Types into the focused place and gives each key's time until the change in `where` is painted. */
async function keyTimes(page: Page, where: string): Promise<number[]> {
  await page.evaluate((selector) => {
    const seen: number[] = [];
    Object.assign(window, { keyTimes: seen });
    let pressed: number | undefined;
    window.addEventListener('keydown', (e) => (pressed = e.timeStamp), true);
    /** Runs `then` once the current frame, or else the next, is on the screen. */
    const painted = (then: () => void) => {
      const channel = new MessageChannel();
      channel.port1.onmessage = then;
      channel.port2.postMessage(null);
    };
    let inFrame = false;
    const tick = () => {
      inFrame = true;
      painted(() => (inFrame = false));
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    new MutationObserver(() => {
      if (pressed === undefined) return;
      const from = pressed;
      pressed = undefined;
      const note = () => seen.push(performance.now() - from);
      if (inFrame) painted(note);
      else requestAnimationFrame(() => painted(note));
    }).observe(document.querySelector(selector) as Element, {
      subtree: true,
      childList: true,
      characterData: true,
    });
  }, where);
  for (let n = 0; n < KEYS; n++) {
    await page.keyboard.press('abcdefgh'[n % 8] as string);
    await page.waitForTimeout(35 + (n % 17)); // so that keys fall anywhere between frames
  }
  const times = await page.evaluate(() => (window as unknown as { keyTimes: number[] }).keyTimes);
  expect(times.length).toBeGreaterThan(KEYS * 0.9);
  return times.slice(10); // the first ones warm up
}

interface Frame {
  /** Since the frame before; long when some were dropped. */
  gap: number;
  /** From the frame's start until it is painted, handling the wheel included. */
  work: number;
}

/** Starts noting frames; the returned function ends it. */
async function frames(page: Page): Promise<() => Promise<Frame[]>> {
  await page.evaluate(() => {
    const seen: Frame[] = [];
    let last = performance.now();
    const tick = (start: number) => {
      const frame = { gap: start - last, work: 0 };
      last = start;
      const painted = new MessageChannel();
      painted.port1.onmessage = () => {
        frame.work = performance.now() - start;
        seen.push(frame);
      };
      painted.port2.postMessage(null);
      if ((window as unknown as { frames: Frame[] }).frames === seen) requestAnimationFrame(tick);
    };
    Object.assign(window, { frames: seen });
    requestAnimationFrame(tick);
  });
  return () =>
    page.evaluate(() => {
      const { frames } = window as unknown as { frames: Frame[] };
      Object.assign(window, { frames: [] });
      return frames;
    });
}

test('key to screen at the shell’s prompt', async ({ page }) => {
  await start(page, { inputBox: false });
  await expect(page.locator('.xterm-rows')).toContainText('❯');
  await page.locator('.xterm-helper-textarea').focus();
  expect(report({ keyShell: median(await keyTimes(page, '.xterm-rows')) })).toBe(true);
});

test('key to screen in the input box', async ({ page }) => {
  await start(page, {});
  await expect(box(page)).toBeFocused();
  const times = await keyTimes(page, '[data-testid="input-box"] .cm-content');
  expect(report({ keyBox: median(times) })).toBe(true);
});

test('100 MB of output, then scrolling through it', async ({ page }) => {
  await start(page, {});
  await expect(box(page)).toBeFocused();
  await page.keyboard.type('cat 100mb.log');
  const flood = await frames(page);
  await page.keyboard.press('Enter');
  await expect.poll(() => ran(page), { timeout: 100_000 }).toContain('cat 100mb.log');
  const pauses = await flood();

  const at100 = await page.locator('.xterm').boundingBox();
  await page.mouse.move((at100?.x ?? 0) + 300, (at100?.y ?? 0) + 200);
  const scroll = await frames(page);
  const rows = page.locator('.xterm-rows');
  const bottom = await rows.textContent();
  for (const step of [-240, 240]) {
    for (let n = 0; n < 75; n++) {
      await page.mouse.wheel(0, step);
      await page.waitForTimeout(16);
    }
    if (step < 0) expect(await rows.textContent()).not.toBe(bottom);
  }
  const scrolled = await scroll();
  const measured = {
    flood: Math.max(...pauses.map((frame) => frame.gap)),
    scroll: at(
      scrolled.map((frame) => frame.work),
      0.95,
    ),
  };
  expect(report(measured)).toBe(true);
});

test('scrolling through many commands, with notes beside them', async ({ page }) => {
  await start(page, { skill: 'beginner' });
  await expect(box(page)).toBeFocused();
  const commands = ['ls', 'git status', 'pnpm test', 'gti status'];
  for (let n = 0; n < 60; n++) {
    await page.keyboard.type(commands[n % 4] as string);
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await ran(page)).length).toBe(n + 1);
    await expect(box(page)).toBeFocused();
  }
  const at100 = await page.locator('.xterm').boundingBox();
  await page.mouse.move((at100?.x ?? 0) + 300, (at100?.y ?? 0) + 200);
  const scroll = await frames(page);
  for (const step of [-120, 120]) {
    for (let n = 0; n < 75; n++) {
      await page.mouse.wheel(0, step);
      await page.waitForTimeout(16);
    }
  }
  const work = (await scroll()).map((frame) => frame.work);
  expect(report({ scrollPage: at(work, 0.95) })).toBe(true);
});
