import { expect, test, type Page } from '@playwright/test';
import { check } from './axe.js';
import { box, palette, ran } from './helpers.js';
import { look } from './playwright.config.js';

test.use({ storageState: look('notebook', 'minimal-light') });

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

test('the shell’s own prompt is above the line, clear of the output', async ({ page }) => {
  await start(page);
  const prompt = page.getByTestId('shell-prompt');
  await expect(prompt).toHaveText('❯ ~/projects/lumen main');
  // Enough to fill the page, so the line is at the bottom.
  for (let i = 0; i < 6; i++) {
    await page.keyboard.type('pnpm test');
    await page.keyboard.press('Enter');
    await expect(heading(page, 'pnpm test').last()).toContainText(String(i + 1));
    await expect(box(page)).toBeFocused();
  }
  // The page may still be moving to its end.
  await expect(async () => {
    const [own, all, pane] = await Promise.all([
      prompt.boundingBox(),
      page.getByTestId('input-box').boundingBox(),
      page.getByTestId('terminal').boundingBox(),
    ]);
    expect(own && all && pane && own.y >= all.y && all.y + all.height <= pane.y + pane.height).toBe(
      true,
    );
  }).toPass({ timeout: 3000 });
  // A click on it leaves the keyboard on the line.
  await prompt.click();
  await expect(box(page)).toBeFocused();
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

for (const theme of ['minimal-light', 'minimal', 'eclipse', 'midnight']) {
  test.describe(theme, () => {
    // A blinking cursor never settles, and the check waits for that.
    test.use({ storageState: look('notebook', theme, { reduceMotion: true, skill: 'beginner' }) });
    test('is readable on the page', async ({ page }) => {
      await start(page);
      await run(page, 'ls');
      await run(page, 'gti status');
      await expect(margin(page).getByText('isn’t a command')).toBeVisible();
      await check(page, theme);
    });
  });
}

const margin = (page: Page) => page.getByTestId('margin');

test.describe('beginner', () => {
  test.use({
    storageState: look('notebook', 'minimal-light', { skill: 'beginner', reduceMotion: true }),
  });

  test('the margin says what each command does, also the one being typed', async ({ page }) => {
    await start(page);
    await run(page, 'git status');
    await expect(margin(page)).toContainText('git Distributed version control system.');
    await page.keyboard.type('git commit -m');
    await expect(margin(page).getByTestId('typing-note')).toContainText('commit Commit files');

    // Beside its command, clear of the page.
    const note = await margin(page).getByText('Distributed').boundingBox();
    const command = await heading(page, 'git status').boundingBox();
    expect(note && command && note.x >= command.x + command.width).toBe(true);
    expect(note && command && note.y < command.y + command.height && note.y > command.y).toBe(true);
  });

  test('a narrow window has no margin; help is below the input line', async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 600 });
    await start(page);
    await run(page, 'gti status');
    await expect(margin(page)).toHaveCount(0);
    await expect(page.getByRole('status', { name: 'Why the command failed' })).toBeVisible();
    await page.setViewportSize({ width: 1200, height: 700 });
    await expect(margin(page).getByText('isn’t a command')).toBeVisible();
  });

  test('is readable', async ({ page }) => {
    await start(page);
    await run(page, 'gti status');
    await page.keyboard.type('git commit -m x');
    await expect(margin(page).getByTestId('typing-note')).toBeVisible();
    await check(page, 'margin');
  });
});

test('Intermediate gets a note only on a failure, and its fix only fills in the line', async ({
  page,
}) => {
  await start(page);
  await run(page, 'git status');
  await expect(margin(page)).toHaveText('');
  await run(page, 'gti status');
  await margin(page).getByRole('button', { name: 'Use this fix' }).click();
  await expect(box(page)).toHaveText('git status');
  expect(await ran(page)).toEqual(['git status', 'gti status']);
});

test.describe('pro', () => {
  test.use({ storageState: look('notebook', 'minimal-light', { skill: 'pro' }) });
  test('has no margin', async ({ page }) => {
    await start(page);
    await run(page, 'ls');
    await expect(margin(page)).toHaveCount(0);
  });
});

const startPage = (page: Page) => page.getByTestId('start-page');

test.describe('the start page', () => {
  test('a recent folder opens with a visible cd, and the page is gone', async ({ page }) => {
    await start(page);
    const recent = startPage(page).getByRole('region', { name: 'Open a recent folder' });
    await expect(recent.getByRole('button')).toHaveCount(3);
    await expect(recent.getByRole('button', { name: /weather-app/ })).toContainText(
      'main, 3 changes',
    );
    await recent.getByRole('button', { name: /weather-app/ }).click();
    await expect(heading(page, 'weather-app')).toBeVisible();
    await expect(startPage(page)).toHaveCount(0);
    expect(await ran(page)).toEqual(['cd /Users/ada/projects/weather-app']);
  });

  test('it steps aside while the shell has the line', async ({ page }) => {
    await start(page);
    await page.keyboard.type('git ');
    await expect(startPage(page)).toBeVisible();
    await palette(page, 'edit in the shell', 'Edit in the shell');
    await expect(startPage(page)).toHaveCount(0);
  });

  test('something half typed is not lost to a folder', async ({ page }) => {
    await start(page);
    await page.keyboard.type('git commit');
    await startPage(page)
      .getByRole('button', { name: /weather-app/ })
      .click();
    await expect(box(page)).toHaveText('cd /Users/ada/projects/weather-app');
    expect(await ran(page)).toEqual([]);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(box(page)).toHaveText('git commit');
  });

  test('a command to try is only put on the line', async ({ page }) => {
    await start(page);
    await startPage(page)
      .getByRole('button', { name: /List the files/ })
      .click();
    await expect(box(page)).toHaveText('ls');
    await expect(box(page)).toBeFocused();
    expect(await ran(page)).toEqual([]);
  });

  test('the next lesson is in the margin, or on the page when there is none', async ({ page }) => {
    await start(page);
    const lesson = page.getByRole('region', { name: 'Your next lesson' });
    await expect(margin(page).getByRole('region', { name: 'Your next lesson' })).toBeVisible();
    await expect(lesson).toHaveCount(1);
    await page.setViewportSize({ width: 900, height: 760 });
    await expect(startPage(page).getByRole('region', { name: 'Your next lesson' })).toBeVisible();
    await expect(lesson).toHaveCount(1);
    await lesson.getByRole('button', { name: 'Start lesson' }).click();
    await expect(page.getByRole('tab')).toHaveCount(2);
    await expect(startPage(page).filter({ visible: true })).toHaveCount(0);
  });

  for (const theme of ['minimal-light', 'midnight']) {
    test.describe(theme, () => {
      test.use({ storageState: look('notebook', theme, { reduceMotion: true }) });
      test('is readable', async ({ page }) => {
        await start(page);
        await expect(startPage(page).getByText('weather-app')).toBeVisible();
        await check(page, `start page, ${theme}`);
      });
    });
  }
});

test('after a restart the commands have their numbers and headings again', async ({ page }) => {
  await start(page);
  await run(page, 'ls');
  await run(page, 'pnpm test');
  // Saved soon after the tabs change (else every 30 s, and on quitting).
  await page.getByRole('button', { name: 'New tab', exact: true }).click();
  await page.getByRole('tab').first().click();
  await expect(async () => {
    const saved = await page.evaluate(() => JSON.stringify({ ...localStorage }));
    expect(saved).toContain('pnpm test');
  }).toPass();

  await page.reload();
  await expect(box(page).filter({ visible: true })).toBeFocused();
  await expect(heading(page, 'ls')).toHaveText(/^1ls0\.\d s$/);
  await expect(heading(page, 'pnpm test')).toHaveText(/^2pnpm testFailed after 0\.\d s$/);
  await expect(startPage(page).filter({ visible: true })).toHaveCount(0);
  await page.keyboard.type('git status');
  await page.keyboard.press('Enter');
  await expect(heading(page, 'git status')).toHaveText(/^3/);
});

test('headings step aside while searching, so no match is covered', async ({ page }) => {
  await start(page);
  await run(page, 'git status');
  await page.keyboard.press('ControlOrMeta+f');
  const find = page.getByRole('textbox', { name: /find/i });
  await expect(find).toBeFocused();
  await expect(heading(page, 'git status')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(heading(page, 'git status')).toBeVisible();
});

test('split panes have no margin, and each its own numbers', async ({ page }) => {
  await start(page);
  await run(page, 'ls');
  await expect(margin(page)).toHaveCount(1);
  await page.keyboard.press('ControlOrMeta+d');
  await expect(box(page)).toHaveCount(2);
  await expect(margin(page)).toHaveCount(0);
  await page.keyboard.type('git status');
  await page.keyboard.press('Enter');
  await expect(heading(page, 'git status')).toHaveText(/^1/);
});

test('the row below the input line never overlaps in narrow panes', async ({ page }) => {
  await start(page);
  await page.setViewportSize({ width: 760, height: 600 });
  await page.keyboard.press('ControlOrMeta+d');
  await expect(box(page)).toHaveCount(2);
  for (const row of await page.getByRole('group', { name: 'Pane context' }).all()) {
    await expect(row.getByText('main')).toBeVisible();
    const parts = await row.evaluate((el) =>
      [...el.children].map((c) => {
        const { left, right } = c.getBoundingClientRect();
        const inner = Math.max(
          right,
          ...[...c.children].map((i) => i.getBoundingClientRect().right),
        );
        return { left, right: inner };
      }),
    );
    parts.slice(1).forEach((part, i) => {
      expect(part.left).toBeGreaterThanOrEqual(parts[i]?.right ?? 0);
    });
  }
});

test.describe('the first launch', () => {
  test.use({ storageState: look('notebook', 'minimal-light', { skill: null }) });
  test('the tour offers the other looks too', async ({ page }) => {
    await page.goto('/');
    const tour = page.getByRole('region', { name: 'Welcome to Lumen' });
    await tour.getByRole('button', { name: 'Next' }).click();
    await tour.getByRole('button', { name: 'Use Classic' }).click();
    await expect(page.getByRole('navigation', { name: 'Panels' })).toHaveCount(0);
    await tour.getByRole('button', { name: 'Use Minimal' }).click();
    await expect(page.getByTestId('dock')).toBeVisible();
    await tour.getByRole('button', { name: 'Use Notebook' }).click();
    await expect(page.getByRole('navigation', { name: 'Panels' })).toBeVisible();
  });
});
