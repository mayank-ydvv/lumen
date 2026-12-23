import { expect, test, type Page } from '@playwright/test';
import { box, palette, ran } from './helpers.js';

const panel = (page: Page) => page.getByRole('complementary', { name: 'Project panel' });
const shot = (page: Page, name: string) =>
  page.screenshot({ path: `results/${name}.png`, animations: 'disabled' });

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(box(page)).toBeFocused();
});

test('a script runs in the terminal, where it can be seen', async ({ page }) => {
  await palette(page, 'project scripts', 'Project scripts');
  await expect(panel(page)).toContainText('1 script isn’t shown');
  await shot(page, 'scripts');
  await panel(page).getByRole('button', { name: 'Run pnpm run test' }).click();
  await expect.poll(() => ran(page)).toEqual(['pnpm run test']);
  // The terminal has the keyboard again.
  await expect(box(page)).toBeFocused();
});

test('containers: state, log, shell, and Docker’s reason when it says no', async ({ page }) => {
  await palette(page, 'docker', 'Docker panel');
  const row = (name: string) => panel(page).getByRole('listitem', { name, exact: true });
  await expect(row('shop-web-1')).toContainText('Up 3 hours');
  await shot(page, 'docker');
  await panel(page).getByRole('button', { name: 'Stop shop-web-1' }).click();
  await expect(row('shop-web-1')).toContainText('Exited');
  await expect(panel(page).getByRole('button', { name: 'Open a shell in shop-web-1' })).toHaveCount(
    0,
  );
  await panel(page).getByRole('button', { name: 'Start shop-worker-1' }).click();
  await expect(panel(page).getByRole('alert')).toContainText('port is already allocated');

  await panel(page).getByRole('button', { name: 'Log of shop-postgres-1' }).click();
  const log = panel(page).getByRole('log');
  await expect(log.getByText('/item/1499')).toBeInViewport();
  await expect(log).toContainText('500 earlier lines');
  await expect(panel(page).getByRole('alert')).toHaveCount(0);
  await shot(page, 'docker-log');
  await log.getByRole('button', { name: 'Show them' }).click();
  await expect(log).toContainText('/item/0 ');
  await panel(page).getByRole('button', { name: 'Back to the containers' }).click();
  await panel(page).getByRole('button', { name: 'Open a shell in shop-postgres-1' }).click();
  await expect.poll(() => ran(page)).toEqual(['docker exec -it bbbbbbbbbbbb sh']);
});

test('without Docker it says so, and looks again when asked', async ({ page }) => {
  await page.evaluate(() => {
    localStorage.setItem('lumen-mock:docker', 'down');
  });
  await page.getByRole('button', { name: 'Project panel' }).click();
  await panel(page).getByRole('tab', { name: 'Docker' }).click();
  await expect(panel(page)).toContainText('Docker isn’t running');
  await page.evaluate(() => {
    localStorage.removeItem('lumen-mock:docker');
  });
  await panel(page).getByRole('button', { name: 'Look again' }).click();
  await expect(panel(page).getByRole('region', { name: 'Containers' })).toBeVisible();
});
