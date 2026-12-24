import { AxeBuilder } from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { box, palette } from './helpers.js';

const tour = (page: Page) => page.getByRole('region', { name: 'Welcome to Lumen' });
const saved = (page: Page) =>
  page.evaluate(
    () =>
      JSON.parse(localStorage.getItem('lumen-mock:settings') ?? '{}') as Record<string, unknown>,
  );

test('the first launch asks four things, applies them at once, and keeps the terminal usable', async ({
  page,
}) => {
  await page.goto('/');
  await expect(tour(page)).toContainText('How well do you know the terminal?');
  await expect(box(page)).toBeFocused();
  await page.screenshot({ path: 'results/tour-1.png', animations: 'disabled' });
  await tour(page)
    .getByRole('radio', { name: /know the basics/ })
    .click();
  await expect(box(page)).toBeFocused();
  await tour(page).getByRole('button', { name: 'Next' }).click();

  await tour(page).getByRole('radio', { name: 'Minimal Light' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme-kind', 'light');
  await page.screenshot({ path: 'results/tour-2.png', animations: 'disabled' });
  await tour(page).getByRole('button', { name: 'Next' }).click();

  await tour(page).getByRole('radio').nth(1).click();
  await tour(page).getByRole('button', { name: 'Next' }).click();

  // AI stays off unless one says otherwise.
  await expect(tour(page).getByRole('radio', { name: /Keep it off/ })).toBeChecked();
  const { violations } = await new AxeBuilder({ page })
    .include('[aria-label="Welcome to Lumen"]')
    .analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
  await tour(page).getByRole('button', { name: 'Next' }).click();

  await page.screenshot({ path: 'results/tour-5.png', animations: 'disabled' });
  await tour(page).getByRole('button', { name: 'Start using Lumen' }).click();
  await expect(tour(page)).toHaveCount(0);
  await expect(box(page)).toBeFocused();
  await expect
    .poll(() => saved(page))
    .toMatchObject({ skill: 'intermediate', theme: 'minimal-light', ai: false });
  expect((await saved(page)).defaultProfile).not.toBeNull();

  await page.reload();
  await expect(box(page)).toBeFocused();
  await expect(tour(page)).toHaveCount(0);
});

test('skipping means Intermediate, and the palette brings it back for the keyboard', async ({
  page,
}) => {
  await page.goto('/');
  await tour(page).getByRole('button', { name: 'Skip the tour' }).click();
  await expect.poll(() => saved(page)).toMatchObject({ skill: 'intermediate' });

  await palette(page, 'welcome', 'Welcome tour');
  await expect(tour(page)).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  // Held as long as a person does: Radix picks the option while the key is down.
  await page.keyboard.press('ArrowDown', { delay: 50 });
  await expect(tour(page).getByRole('radio', { name: /live in here/ })).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(tour(page)).toHaveCount(0);
  await expect(box(page)).toBeFocused();
});

test('who is new to this gets the first lesson at the end', async ({ page }) => {
  await page.goto('/');
  await tour(page)
    .getByRole('radio', { name: /new to this/ })
    .click();
  for (let i = 0; i < 4; i++) await tour(page).getByRole('button', { name: 'Next' }).click();
  const { violations } = await new AxeBuilder({ page })
    .include('[aria-label="Welcome to Lumen"]')
    .analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
  await page.screenshot({ path: 'results/tour-lesson.png', animations: 'disabled' });
  await tour(page).getByRole('button', { name: 'Start the first lesson' }).click();
  await expect(tour(page)).toHaveCount(0);
  await expect(page.getByRole('complementary', { name: 'Lessons' })).toContainText(
    'Files, folders, programs',
  );
});

test('the Agent panel leads to the lessons, at the first one that isn’t finished', async ({
  page,
}) => {
  await page.goto('/');
  await tour(page).getByRole('button', { name: 'Skip the tour' }).click();
  const agent = page.getByRole('complementary', { name: 'Agent panel' });
  const lessons = page.getByRole('complementary', { name: 'Lessons' });
  await page.getByRole('button', { name: 'Agent panel' }).click();
  await agent.getByRole('button', { name: 'Start the first lesson' }).click();
  await expect(agent).toHaveCount(0);
  await lessons.getByRole('button', { name: 'Next' }).click();

  // Begun, so it is the one to go on with.
  await page.getByRole('button', { name: 'Agent panel' }).click();
  await agent.getByRole('button', { name: 'Go on with “Files, folders, programs”' }).click();
  await expect(agent).toHaveCount(0);
  await expect(lessons).toBeVisible();
});
