import { expect, test, type Page } from '@playwright/test';
import { check } from './axe.js';
import { box, palette } from './helpers.js';
import { look } from './playwright.config.js';

test.use({
  storageState: look('minimal', 'minimal', { skill: 'intermediate', reduceMotion: true }),
  permissions: ['clipboard-read', 'clipboard-write'],
});

const gallery = (page: Page) => page.getByRole('radiogroup', { name: 'Theme' });
const card = (page: Page, name: string) => gallery(page).getByRole('radio', { name, exact: true });
const editor = (page: Page) => page.getByRole('group', { name: /^Edit / });
const background = (page: Page) =>
  page.evaluate(() => document.documentElement.style.getPropertyValue('--t-bg'));
const saved = (page: Page) =>
  page.evaluate(
    () =>
      JSON.parse(localStorage.getItem('lumen-mock:settings') ?? '{}') as {
        theme: string;
        ownThemes?: { id: string; name: string; background: string }[];
      },
  );
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function settings(page: Page): Promise<void> {
  await page.goto('/');
  await expect(box(page)).toBeFocused();
  await button(page, 'Settings').click();
  await expect(gallery(page)).toBeVisible();
}

test('five themes, and one of one’s own that shows at once and lasts', async ({ page }) => {
  await settings(page);
  await expect(gallery(page).getByRole('radio')).toHaveCount(5);
  await card(page, 'Sun').click();
  await button(page, 'New theme').click();

  await expect(page.getByLabel('Name', { exact: true })).toBeFocused();
  await page.keyboard.type('Moss');
  await expect(card(page, 'Moss')).toBeChecked();
  await page.getByLabel('Pick background').fill('#10201a');
  await expect.poll(() => background(page)).toBe('#10201a');
  // Half a colour changes nothing; three digits are one.
  await page.getByLabel('Background as text').fill('#22');
  expect(await background(page)).toBe('#10201a');
  await page.getByLabel('Background as text').fill('123');
  await expect.poll(() => background(page)).toBe('#112233');
  await page.screenshot({ path: 'results/theme-editor.png' });
  await button(page, 'Done').click();
  await expect(editor(page)).toHaveCount(0);

  await expect
    .poll(() => saved(page))
    .toMatchObject({ theme: 'own-1', ownThemes: [{ name: 'Moss', background: '#112233' }] });
  await page.reload();
  await expect(box(page)).toBeFocused();
  expect(await background(page)).toBe('#112233');

  // Also by name in the palette, like the others.
  await palette(page, 'theme sun', 'Theme: Sun');
  await expect.poll(() => background(page)).not.toBe('#112233');
  await palette(page, 'theme moss', 'Theme: Moss');
  await expect.poll(() => background(page)).toBe('#112233');
});

test('undo brings back what was there, and delete asks first', async ({ page }) => {
  await settings(page);
  const before = await background(page);
  await button(page, 'New theme').click();
  await expect(button(page, 'Undo changes')).toBeDisabled();
  await page.getByLabel('Name', { exact: true }).fill('Red');
  await page.getByLabel('Background as text').fill('#400000');
  await expect.poll(() => background(page)).toBe('#400000');
  await button(page, 'Undo changes').click();
  await expect.poll(() => background(page)).toBe(before);
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('My theme');
  await expect(page.getByLabel('Background as text')).toHaveValue(before);

  await button(page, 'Delete theme').click();
  await button(page, 'Keep').click();
  await expect(card(page, 'My theme')).toBeVisible();
  await button(page, 'Delete theme').click();
  await button(page, 'Delete').click();
  await expect(gallery(page).getByRole('radio')).toHaveCount(5);
  await expect(card(page, 'Minimal')).toBeChecked();
});

test('says what is hard to read, and mends it with a click', async ({ page }) => {
  await settings(page);
  await button(page, 'New theme').click();
  await page.getByLabel('Text as text').fill('#333333');
  const warning = editor(page).getByRole('status');
  await expect(warning).toContainText('Hard to read on this background.');
  await check(page, 'editor with a warning');
  // Without taking the keyboard from the field, as a click may do on a Mac.
  await warning.getByRole('button').evaluate((b: HTMLElement) => {
    b.click();
  });
  await expect(warning).toHaveCount(0);
  await expect(page.getByLabel('Text as text')).not.toHaveValue('#333333');
  await check(page, 'editor');
});

test('a copied theme can be pasted, anything else is refused', async ({ page }) => {
  await settings(page);
  await button(page, 'New theme').click();
  await page.getByLabel('Name', { exact: true }).fill('Moss');
  await page.getByLabel('Accent as text').fill('#ff9040');
  await button(page, 'Done').click();
  await button(page, 'Copy to share').click();
  await expect(button(page, 'Copied')).toBeVisible();
  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text).toContain('#ff9040');

  await button(page, 'Paste a theme').click();
  const field = page.getByLabel('Copied theme');
  await field.fill('{"name":"x"}');
  await button(page, 'Add theme').click();
  await expect(page.getByRole('alert')).toContainText('isn’t a theme from Lumen');
  await check(page, 'refused theme');
  await field.fill(text);
  await button(page, 'Add theme').click();
  await expect(card(page, 'Moss 2')).toBeChecked();
});

test('high contrast works with every theme', async ({ page }) => {
  await settings(page);
  const contrast = () => page.evaluate(() => document.documentElement.dataset.contrast);
  expect(await contrast()).toBe('normal');
  await page.getByRole('switch', { name: 'High contrast' }).click();
  await expect.poll(contrast).not.toBe('normal');
  await card(page, 'Midnight').click();
  await expect.poll(contrast).not.toBe('normal');
  await check(page, 'Midnight, high contrast', true);
});
