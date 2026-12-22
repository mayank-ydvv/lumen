import { expect, type Page } from '@playwright/test';

/** Commands the mock shell ran, oldest first. */
export const ran = (page: Page) =>
  page.evaluate(() => (window as unknown as { lumenMockRan: string[] }).lumenMockRan);

export const box = (page: Page) => page.getByTestId('input-box').locator('.cm-content');

export async function palette(page: Page, query: string, title: string): Promise<void> {
  // Both shortcuts, so the tests run on every system.
  const mac = await page.evaluate(() => navigator.userAgent.includes('Mac'));
  await page.keyboard.press(mac ? 'Meta+K' : 'Control+Shift+P');
  await page.getByLabel('Search commands').fill(query);
  await expect(page.getByRole('option', { name: title }).first()).toBeVisible();
  await page.getByRole('option', { name: title }).first().click();
}
