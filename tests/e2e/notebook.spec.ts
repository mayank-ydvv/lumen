import { expect, test, type Page } from '@playwright/test';
import { check } from './axe.js';
import { box, ran } from './helpers.js';
import { look } from './playwright.config.js';

test.use({ storageState: look('notebook', 'notebook') });

const heading = (page: Page, text: string) =>
  page.getByTestId('heading').filter({ visible: true, hasText: text });

async function start(page: Page): Promise<void> {
  await page.goto('/');
  const skip = page.getByRole('button', { name: 'Skip' });
  await expect(box(page).or(skip).first()).toBeVisible();
  if (await skip.isVisible()) await skip.click();
  await expect(box(page)).toBeFocused();
}

async function run(page: Page, command: string): Promise<void> {
  await page.keyboard.type(command);
  await page.keyboard.press('Enter');
  await expect(heading(page, command)).toBeVisible();
  await expect(box(page)).toBeFocused();
}

test('commands are numbered, with their time or that they failed', async ({ page }) => {
  await start(page);
  await run(page, 'ls');
  await run(page, 'pnpm test');
  await expect(heading(page, 'ls')).toHaveText(/^1ls0\.\d s$/);
  await expect(heading(page, 'pnpm test')).toHaveText(/^2pnpm testFailed after 0\.\d s$/);

  // The heading ends above the output, and the frame is below everything.
  const frame = await page.getByTestId('input-box').boundingBox();
  const last = await heading(page, 'pnpm test').boundingBox();
  expect(frame && last && frame.y > last.y + last.height).toBe(true);
});

test('the Run button runs what is typed', async ({ page }) => {
  await start(page);
  await page.keyboard.type('git status');
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(heading(page, 'git status')).toBeVisible();
  expect(await ran(page)).toEqual(['git status']);
});

test('the top bar names its panels; a narrow window shows only their icons', async ({ page }) => {
  await start(page);
  const panels = page.getByRole('navigation', { name: 'Panels' });
  for (const name of ['Git', 'Docker', 'Scripts', 'Agent', 'Lessons']) {
    await expect(panels.getByText(name, { exact: true })).toBeVisible();
  }
  await panels.getByRole('button', { name: 'Docker' }).click();
  await expect(page.getByRole('complementary')).toBeVisible();
  await panels.getByRole('button', { name: 'Docker' }).click();
  await expect(page.getByRole('complementary')).toBeHidden();

  await page.setViewportSize({ width: 760, height: 600 });
  const docker = panels.getByRole('button', { name: 'Docker' }); // still its name, for screen readers
  await expect(docker).toBeVisible();
  expect((await docker.boundingBox())?.width).toBeLessThan(40);
});

test('Classic is one setting away, and back', async ({ page }) => {
  await start(page);
  await run(page, 'ls');
  const setLook = async (name: string) => {
    await page.getByRole('button', { name: 'Settings' }).click();
    const looks = page.getByRole('radiogroup', { name: 'Main screen' });
    await looks.getByRole('radio', { name }).click();
    await page.getByRole('button', { name: 'Close settings' }).click();
  };
  await setLook('Classic');
  await expect(heading(page, 'ls')).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: 'Panels' })).toHaveCount(0);
  await setLook('Notebook');
  await expect(heading(page, 'ls')).toBeVisible();
});

for (const theme of ['notebook', 'notebook-night', 'lumen-dark', 'solarized-light']) {
  test.describe(theme, () => {
    // A blinking cursor never settles, and the check waits for that.
    test.use({ storageState: look('notebook', theme, { reduceMotion: true }) });
    test('is readable on the page', async ({ page }) => {
      await start(page);
      await run(page, 'ls');
      await run(page, 'pnpm test');
      await check(page, theme);
    });
  });
}
