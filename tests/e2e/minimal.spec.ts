import { expect, test, type Page } from '@playwright/test';
import { check } from './axe.js';
import { box, palette, ran } from './helpers.js';
import { look } from './playwright.config.js';

test.use({ storageState: look('minimal', 'minimal', { skill: 'beginner', computerLine: true }) });

const heading = (page: Page, text: string) =>
  page.getByTestId('heading').filter({ visible: true, hasText: text });
const notes = (page: Page) => page.getByTestId('line-note');
const dock = (page: Page) => page.getByTestId('dock');

async function start(page: Page): Promise<void> {
  await page.goto('/');
  await expect(box(page)).toBeFocused();
}

async function run(page: Page, command: string): Promise<void> {
  await page.keyboard.type(command);
  await page.keyboard.press('Enter');
  await expect(heading(page, command)).toBeVisible();
  await expect(box(page)).toBeFocused();
}

/** Position on the page, of something that must be there. */
async function rect(page: Page, what: ReturnType<typeof dock>) {
  const found = await what.boundingBox();
  if (!found) throw new Error('not on the page');
  return { ...found, bottom: found.y + found.height, right: found.x + found.width };
}

test('commands have their time, and say when they failed', async ({ page }) => {
  await start(page);
  await run(page, 'ls');
  await run(page, 'gti status');
  await expect(heading(page, 'ls')).toHaveText(/^❯ls\d?\d:\d\d( [AP]M)?$/);
  await expect(heading(page, 'gti status')).toHaveText(/^❯gti statusfailed\s+\d?\d:\d\d( [AP]M)?$/);
});

test('one line below the output explains, and offers a fix that only fills in', async ({
  page,
}) => {
  await start(page);
  await run(page, 'ls');
  await expect(notes(page)).toHaveText(/directory/i);
  await run(page, 'gti status');
  const why = page.getByRole('status', { name: 'Why the command failed' });
  await expect(why).toContainText('isn’t a command on this computer.');
  // It is between its command and the input line, and covers neither.
  const [note, command, line] = await Promise.all([
    rect(page, why),
    rect(page, heading(page, 'gti status')),
    rect(page, dock(page)),
  ]);
  expect(note.y).toBeGreaterThanOrEqual(command.bottom);
  expect(note.bottom).toBeLessThanOrEqual(line.y);

  await why.getByRole('button', { name: 'More' }).click();
  await expect(page.getByText('The name may be misspelled')).toBeVisible();
  await why.getByRole('button', { name: 'Use git status' }).click();
  await expect(box(page)).toHaveText('git status');
  expect(await ran(page)).toEqual(['ls', 'gti status']);
});

test('the input line stays at the bottom and grows upwards', async ({ page }) => {
  await start(page);
  const before = await rect(page, dock(page));
  const footer = await rect(page, page.getByRole('contentinfo', { name: 'This computer' }));
  expect(Math.abs(before.bottom - footer.y)).toBeLessThan(2);
  await run(page, 'ls');
  expect((await rect(page, dock(page))).y).toBe(before.y);

  await page.keyboard.type('for f in *; do');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('echo $f');
  await expect.poll(async () => (await rect(page, dock(page))).y).toBeLessThan(before.y);
  expect((await rect(page, dock(page))).bottom).toBe(before.bottom);
});

test('while a command runs the strip says so, and the size stays', async ({ page }) => {
  await start(page);
  const before = await rect(page, dock(page));
  await page.keyboard.type('pnpm dev\r');
  await expect(dock(page).getByText('Running. Ctrl+C stops it.')).toBeVisible();
  await expect(box(page)).toBeHidden();
  await expect(heading(page, 'pnpm dev')).toContainText('running');
  expect(await rect(page, dock(page))).toEqual(before);
});

test('folder, branch and version are above the input line', async ({ page }) => {
  await start(page);
  const facts = page.getByRole('group', { name: 'Pane context' });
  await expect(facts).toContainText('me@studio');
  await expect(facts).toContainText('~/projects/lumen');
  await expect(facts).toContainText('main, 2 changes');
  await facts.getByRole('button', { name: 'main' }).click();
  await expect(page.getByRole('tab', { name: 'Git' })).toHaveAttribute('aria-selected', 'true');
});

test('the start page shows this computer, and a folder is one click away', async ({ page }) => {
  await start(page);
  const welcome = page.getByTestId('start-page');
  await expect(welcome.getByTestId('letters')).toBeVisible();
  await expect(welcome.getByRole('region', { name: 'This computer' })).toContainText('Apple M3');
  await expect(welcome.getByRole('region', { name: 'Next lesson' })).toBeVisible();

  // A small window keeps the folders and drops the picture.
  await page.setViewportSize({ width: 700, height: 460 });
  await expect(welcome.getByTestId('letters')).toBeHidden();
  await welcome.getByRole('button', { name: 'weather-app' }).click();
  await expect.poll(() => ran(page)).toHaveLength(1);
  expect((await ran(page))[0]).toMatch(/^cd .*weather-app/);
  await expect(welcome).toHaveCount(0);
});

test('the line at the bottom can be switched off', async ({ page }) => {
  await start(page);
  const line = page.getByRole('contentinfo', { name: 'This computer' });
  await expect(line).toContainText('Processor 34 %');
  await expect(line).toContainText('Memory 9.8 of 16 GB');
  await expect(line).toContainText('Disk 49 GB free');
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('switch', { name: 'Line at the bottom' }).click();
  await expect(line).toHaveCount(0);
});

test('nothing is read while the window can’t be seen', async ({ page }) => {
  await start(page);
  const calls = () =>
    page.evaluate(() => (window as unknown as { lumenMockLoads: number }).lumenMockLoads);
  const seen = (hidden: boolean) =>
    page.evaluate((value) => {
      Object.defineProperty(document, 'hidden', { value, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
  const first = await calls();
  await expect.poll(calls).toBeGreaterThan(first);
  await seen(true);
  const before = await calls();
  await page.waitForTimeout(3500); // longer than the time between two readings
  expect(await calls()).toBe(before);
  await seen(false);
  await expect.poll(calls).toBe(before + 1);
});

test('the other looks are one setting away, and back', async ({ page }) => {
  await start(page);
  await run(page, 'ls');
  await page.getByRole('button', { name: 'Settings' }).click();
  const choose = (name: string) => page.getByRole('radio', { name, exact: true }).first().click();
  await choose('Notebook');
  await expect(dock(page)).toBeHidden();
  await expect(page.getByRole('contentinfo', { name: 'This computer' })).toHaveCount(0);
  await choose('Classic');
  await expect(page.getByRole('navigation', { name: 'Panels' })).toHaveCount(0);
  await choose('Minimal');
  await page.getByRole('button', { name: 'Close settings' }).click();
  await expect(dock(page)).toBeVisible();
  await expect(box(page)).toBeFocused();
  await page.keyboard.type('pwd\r');
  await expect.poll(() => ran(page)).toEqual(['ls', 'pwd']);
});

test('split panes have an input line each', async ({ page }) => {
  await start(page);
  await run(page, 'ls');
  await page.keyboard.press('ControlOrMeta+d');
  await expect(dock(page)).toHaveCount(2);
  const [left, right] = await Promise.all([
    rect(page, dock(page).nth(0)),
    rect(page, dock(page).nth(1)),
  ]);
  expect(left.right).toBeLessThanOrEqual(right.x + 1);
  await expect(box(page).nth(1)).toBeFocused();
  await page.keyboard.type('pwd\r');
  await expect(heading(page, 'pwd')).toBeVisible();
  expect((await rect(page, heading(page, 'pwd'))).x).toBeGreaterThanOrEqual(right.x);
  expect(await ran(page)).toEqual(['ls', 'pwd']);
});

for (const theme of ['minimal', 'minimal-light', 'sun', 'eclipse', 'midnight']) {
  test.describe(theme, () => {
    test.use({
      storageState: look('minimal', theme, {
        skill: 'beginner',
        reduceMotion: true,
        computerLine: true,
        ai: true,
      }),
    });
    test('can be read and used by everyone', async ({ page }) => {
      await start(page);
      await expect(page.getByTestId('letters')).toBeVisible();
      await check(page, 'start page');
      await page.screenshot({ path: `results/start-${theme}.png` });
      await run(page, 'ls');
      await run(page, 'gti status');
      await expect(notes(page)).toHaveCount(2);
      await check(page, 'commands');
      await page.getByRole('button', { name: /^Git/ }).first().click();
      await check(page, 'git panel');
      await palette(page, 'lessons', 'Lessons');
      await check(page, 'lessons');
    });
  });
}

for (const [open, name] of [
  ['Git panel', 'Project panel'],
  ['Agent panel (runs Claude Code)', 'Agent panel'],
] as const) {
  test(`the wide ${name} covers the input line`, async ({ page }) => {
    await start(page);
    await palette(page, open, open);
    const panel = page.getByRole('complementary', { name });
    await panel.getByRole('button', { name: 'Make the panel wide' }).click();
    const covered = () =>
      panel.evaluate((e) => {
        const { left, width, bottom } = e.getBoundingClientRect();
        return e.contains(document.elementFromPoint(left + width / 2, bottom - 20));
      });
    await expect.poll(covered).toBe(true);
  });
}
