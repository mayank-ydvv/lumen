import { expect, test, type Page } from '@playwright/test';
import { box, palette, ran } from './helpers.js';

const dialog = (page: Page) => page.getByTestId('danger-dialog');

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(box(page)).toBeFocused();
});

test('a dangerous command waits for a yes, in the box and at the shell’s own prompt', async ({
  page,
}) => {
  // The box: Cancel has the focus and keeps the text.
  await page.keyboard.type('rm -rf ~');
  await page.keyboard.press('Enter');
  await expect(dialog(page)).toContainText('This deletes your home folder');
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.screenshot({ path: 'results/danger.png', animations: 'disabled' });
  await page.keyboard.press('Enter');
  await expect(dialog(page)).toHaveCount(0);
  await expect(box(page)).toHaveText('rm -rf ~');
  await expect(box(page)).toBeFocused();
  expect(await ran(page)).toEqual([]);

  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Run anyway' }).click();
  await expect.poll(() => ran(page)).toEqual(['rm -rf ~']);

  // The shell's own prompt.
  await expect(box(page)).toBeFocused();
  await page.keyboard.type('git reset');
  await palette(page, 'edit in the shell', 'Edit in the shell');
  await expect(page.getByLabel('Terminal input')).toBeFocused();
  await page.keyboard.type(' --hard');
  await page.keyboard.press('Enter');
  await expect(dialog(page)).toContainText('uncommitted changes');
  await page.keyboard.press('Escape');
  await page.keyboard.type(' HEAD');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Run anyway' }).click();
  await expect.poll(() => ran(page)).toEqual(['rm -rf ~', 'git reset --hard HEAD']);
});

test('keys pressed right after Enter arrive in order', async ({ page }) => {
  await page.keyboard.type('echo one\recho two\recho three\r');
  await expect.poll(() => ran(page)).toEqual(['echo one', 'echo two', 'echo three']);
});

test('re-running and workflows ask too, and a rule can be switched off', async ({ page }) => {
  await palette(page, 'release', 'Run workflow: Release a version');
  await page.getByLabel('version').fill('git reset --hard');
  await page.keyboard.press('Enter');
  await expect(dialog(page)).toBeVisible();
  await page.keyboard.press('Escape');
  const card = page.getByLabel('Workflow Release a version');
  await expect(card).toContainText('You stopped this step.');
  expect(await ran(page)).toEqual([]);
  await card.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Run anyway' }).click();
  await expect(card).toContainText('Done');
  await card.getByRole('button', { name: 'Dismiss' }).click();
  expect(await ran(page)).toHaveLength(2);

  await page.locator('.xterm-screen').hover({ position: { x: 200, y: 70 } });
  await page.getByRole('button', { name: 'Re-run' }).click();
  await expect(dialog(page)).toBeVisible();
  await page.keyboard.press('Escape');
  expect(await ran(page)).toHaveLength(2);

  await palette(page, 'settings', 'Open settings');
  await page.getByRole('tab', { name: 'Learn' }).click();
  await page.getByRole('switch', { name: /uncommitted/ }).click();
  await page.screenshot({ path: 'results/settings-learn.png', animations: 'disabled' });
  await page.keyboard.press('Escape');
  await expect(box(page)).toBeFocused();
  await page.keyboard.type('git reset --hard');
  await page.keyboard.press('Enter');
  await expect.poll(() => ran(page)).toHaveLength(3);
});
