import { expect, type Page } from '@playwright/test';

/** Commands the mock shell ran, oldest first. */
export const ran = (page: Page) =>
  page.evaluate(() => (window as unknown as { lumenMockRan: string[] }).lumenMockRan);

export const box = (page: Page) => page.getByTestId('input-box').locator('.cm-content');

/** Whether the page has the shortcuts of macOS, so that the tests run on every system. */
const onMac = (page: Page) => page.evaluate(() => navigator.userAgent.includes('Mac'));

export async function palette(page: Page, query: string, title: string): Promise<void> {
  await page.keyboard.press((await onMac(page)) ? 'Meta+K' : 'Control+Shift+P');
  await page.getByLabel('Search commands').fill(query);
  await expect(page.getByRole('option', { name: title }).first()).toBeVisible();
  await page.getByRole('option', { name: title }).first().click();
}

/** Presses a shortcut whose key is the same everywhere: ⌘D here is Ctrl+Shift+D elsewhere. */
export async function shortcut(page: Page, key: 'D' | 'F'): Promise<void> {
  await page.keyboard.press(
    (await onMac(page)) ? `Meta+${key.toLowerCase()}` : `Control+Shift+${key}`,
  );
}
