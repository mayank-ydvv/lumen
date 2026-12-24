import { expect, test, type Page } from '@playwright/test';
import course from '../../ui/src/dev/course.json' with { type: 'json' };
import { check } from './axe.js';
import { look } from './playwright.config.js';

/** The course for beginners, with its real texts (course.json is written by the core's tests). */
test.use({ storageState: look('notebook', 'notebook', { skill: 'beginner' }) });

const drawer = (page: Page) => page.getByRole('complementary', { name: 'Lessons' });
const lesson = (id: string) => {
  const found = course.lessons.find((l) => l.id === id);
  if (!found) throw new Error(`no lesson ${id}`);
  return found;
};

/** Plays a lesson with commands from its first step to its end, in the tab that it opened. */
async function play(page: Page, id: string): Promise<void> {
  const input = page.getByRole('textbox', { name: 'Command input' }).last();
  for (const [i, step] of lesson(id).steps.entries()) {
    const region = drawer(page).getByRole('region', { name: `Step ${String(i + 1)}` });
    await expect(region.getByRole('heading')).toHaveText(step.title);
    if (step.todo.type === 'read') await region.getByRole('button', { name: 'Next' }).click();
    if (step.todo.type === 'choose') {
      const good = (lesson(id).wrong[i] ?? []).indexOf(null);
      await region.getByRole('listitem').getByRole('button').nth(good).click();
    }
    if (!('solution' in step.todo)) continue;
    // After reading, the keyboard is back in the terminal.
    await expect(input).toBeFocused();
    await expect(input).toHaveText(/^(Type a command)?$/);
    await page.keyboard.type(`${String(step.todo.solution)}\n`);
  }
  await expect(drawer(page)).toContainText('You finished this lesson');
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('input-box').locator('.cm-content')).toBeFocused();
  await page.getByRole('button', { name: 'Lessons', exact: true }).click();
});

for (const id of ['computer', 'claude']) {
  test(`“${lesson(id).title}” with the keyboard alone`, async ({ page }) => {
    await drawer(page)
      .getByRole('button', { name: new RegExp(lesson(id).title) })
      .focus();
    await page.keyboard.press('Enter');
    for (const [i, step] of lesson(id).steps.entries()) {
      const region = drawer(page).getByRole('region', { name: `Step ${String(i + 1)}` });
      await expect(region.getByRole('heading')).toHaveText(step.title);
      if (step.todo.type === 'choose') {
        await expect(region).toBeFocused();
        const wrong = lesson(id).wrong[i] ?? [];
        const [bad, good] = [wrong.findIndex((w) => w !== null), wrong.indexOf(null)];
        // An explained answer can hold buttons for words, after its own.
        const option = (n: number) =>
          region.getByRole('listitem').nth(n).getByRole('button').first();
        await option(bad).press('Enter');
        await expect(region).toContainText('Not quite.');
        await option(good).press('Enter');
      } else {
        await expect(region.getByRole('button', { name: 'Next' })).toBeFocused();
        await page.keyboard.press('Enter');
      }
    }
    await expect(drawer(page)).toContainText('You finished this lesson');
    // No terminal was needed.
    await expect(page.getByRole('tab')).toHaveCount(1);
  });
}

test('a word can be looked up, and is not marked where it is explained', async ({ page }) => {
  await drawer(page)
    .getByRole('button', { name: /Files, folders/ })
    .click();
  const region = (n: number) => drawer(page).getByRole('region', { name: `Step ${String(n)}` });
  await expect(region(1).getByRole('button', { name: 'file', exact: true })).toHaveCount(0);
  await region(1).getByRole('button', { name: 'Next' }).click();
  await region(2).getByRole('button', { name: 'file', exact: true }).click();
  const meaning = page.getByRole('dialog', { name: 'What “file” means' });
  await expect(meaning).toContainText('kept on a computer under a name');
  await page.keyboard.press('Escape');
  await expect(meaning).toHaveCount(0);
});

test('a lesson goes on where it was left', async ({ page }) => {
  const card = drawer(page).getByRole('button', { name: /Files, folders/ });
  await card.click();
  await drawer(page).getByRole('button', { name: 'Next' }).click();
  await drawer(page).getByRole('button', { name: 'All lessons' }).click();
  await expect(card).toContainText('Going on now');
  await drawer(page)
    .getByRole('button', { name: /Meet Claude Code/ })
    .click();
  await drawer(page).getByRole('button', { name: 'All lessons' }).click();
  await expect(card).toContainText('1 of 9 steps');
  await card.click();
  await expect(drawer(page).getByRole('region', { name: 'Step 2' })).toBeVisible();
  await drawer(page).getByRole('button', { name: 'Start over' }).click();
  await expect(drawer(page).getByRole('region', { name: 'Step 1' })).toBeVisible();
});

test('the first commands: reading, then typing', async ({ page }) => {
  await drawer(page)
    .getByRole('button', { name: /Your first commands/ })
    .click();
  await expect(page.getByRole('tab')).toHaveCount(2);
  await expect(page.getByRole('textbox', { name: 'Command input' })).toBeFocused();
  await play(page, 'terminal');
});

test('the course on the computer is folded, and leads from lesson to lesson', async ({ page }) => {
  const course = drawer(page).getByRole('button', { name: /^How your computer works/ });
  await expect(course).toHaveAttribute('aria-expanded', 'false');
  await expect(drawer(page).getByRole('button', { name: /Next for you/ })).toHaveText(
    /Files, folders/,
  );
  await course.click();
  await drawer(page)
    .getByRole('button', { name: /What is inside/ })
    .click();
  await play(page, 'inside');
  await drawer(page).getByRole('button', { name: 'More lessons' }).click();
  // Now this is the course that is open.
  await expect(course).toHaveAttribute('aria-expanded', 'true');
  await expect(course).toContainText('1 of');
  await drawer(page)
    .getByRole('button', { name: /What an operating system does/ })
    .click();
  await play(page, 'system');
  await drawer(page).getByRole('button', { name: 'Next: From power button' }).click();
  await expect(drawer(page).getByRole('region', { name: 'Step 1' })).toContainText('Empty memory');
});

for (const theme of ['notebook', 'notebook-night']) {
  test.describe(theme, () => {
    test.use({ storageState: look('notebook', theme, { skill: 'beginner', reduceMotion: true }) });
    test('can be read by everyone', async ({ page }) => {
      await expect(drawer(page)).toContainText('XP');
      await check(page, `the list, ${theme}`);
      await drawer(page)
        .getByRole('button', { name: /Files, folders/ })
        .click();
      await expect(drawer(page).getByRole('region', { name: 'Step 1' })).toBeVisible();
      await check(page, `reading, ${theme}`);
      await drawer(page).getByRole('button', { name: 'Next' }).click();
      await drawer(page).getByRole('button', { name: 'The screen' }).click();
      await expect(drawer(page)).toContainText('Not quite.');
      await check(page, `a wrong answer, ${theme}`);
    });
  });
}
