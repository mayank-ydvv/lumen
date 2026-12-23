import { expect, test } from '@playwright/test';
import { box, palette } from './helpers.js';

test('the About page says the version, the licences and where error notes are', async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem('lumen-mock:settings', JSON.stringify({ skill: 'pro' }));
  });
  await page.route('**/licenses.txt', (route) =>
    route.fulfill({ contentType: 'text/plain', body: 'MIT License of a library' }),
  );
  await page.goto('/');
  await expect(box(page)).toBeFocused();
  await palette(page, 'settings', 'Settings');
  await page.getByRole('tab', { name: 'About' }).click();
  await expect(page.getByText('0.1.0-mock')).toBeVisible();
  await expect(page.getByText('2 of up to 10 notes')).toBeVisible();
  await page.getByRole('button', { name: 'Show their licences' }).click();
  await expect(page.getByLabel('Licences')).toHaveValue(/MIT License/);
  await page.screenshot({ path: 'results/about.png' });
});
