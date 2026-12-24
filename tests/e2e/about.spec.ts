import { expect, test } from '@playwright/test';
import { box, palette } from './helpers.js';

test('the About page says the version, the licences and where error notes are', async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem('lumen-mock:settings', JSON.stringify({ skill: 'pro', look: 'classic' }));
  });
  await page.route('**/licenses.txt', (route) =>
    route.fulfill({ contentType: 'text/plain', body: 'MIT License of a library' }),
  );
  await page.goto('/');
  await expect(box(page)).toBeFocused();
  await palette(page, 'settings', 'Settings');
  await page.getByRole('tab', { name: 'About' }).click();
  await expect(page.getByText('0.1.0-mock')).toBeVisible();
  const logo = page.getByRole('tabpanel').locator('img');
  await expect
    .poll(() => logo.evaluate((i: HTMLImageElement) => i.naturalWidth))
    .toBeGreaterThan(0);
  await expect(page.getByText('2 of up to 10 notes')).toBeVisible();
  await page.getByRole('button', { name: 'Show their licences' }).click();
  await expect(page.getByLabel('Licences')).toHaveValue(/MIT License/);
  await page.screenshot({ path: 'results/about.png' });
});

test('updates: looked for and installed only on a click, and a refusal is said', async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem('lumen-mock:settings', JSON.stringify({ skill: 'pro', look: 'classic' }));
  });
  await page.goto('/');
  await expect(box(page)).toBeFocused();
  await palette(page, 'settings', 'Settings');
  await page.getByRole('tab', { name: 'About' }).click();
  const look = page.getByRole('button', { name: 'Look for a new version' });
  await look.click();
  await expect(page.getByText('This is the newest version.')).toBeVisible();

  await page.evaluate(() => {
    const update = { version: '0.2.0', notes: 'Faster.\n<b id="html">Not bold</b>' };
    localStorage.setItem('lumen-mock:update', JSON.stringify(update));
  });
  await look.click();
  await expect(page.getByText('Lumen 0.2.0 is available.')).toBeVisible();
  await expect(page.getByLabel('What’s new')).toContainText('<b id="html">Not bold</b>');
  await expect(page.locator('#html')).toHaveCount(0);
  await page.screenshot({ path: 'results/update.png' });
  await page.getByRole('button', { name: 'Install and restart' }).click();
  await expect(page.getByText(/wasn’t installed: wrong signature/)).toBeVisible();
});
