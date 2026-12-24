import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { box, palette } from '../helpers.js';
import { look } from '../playwright.config.js';

const OUT = '../../docs/images';
const own = {
  id: 'own-1',
  name: 'Moss',
  background: '#10201a',
  text: '#e8e0cc',
  accent: '#ff9d5c',
  base: 'sun',
};

const still = (page: Page) => page.waitForTimeout(700);
async function shot(page: Page, name: string): Promise<void> {
  await page.mouse.move(600, 2); // nothing is pointed at
  await still(page);
  await page.screenshot({ path: `${OUT}/${name}.png`, animations: 'disabled' });
}
async function run(page: Page, ...commands: string[]): Promise<void> {
  for (const command of commands) {
    await expect(box(page)).toBeFocused();
    await page.keyboard.type(command);
    await page.keyboard.press('Escape'); // closes the suggestions
    await page.keyboard.press('Enter');
    await still(page);
  }
}
const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: typeof name === 'string' }).first();
const agent = (page: Page) => page.getByRole('complementary', { name: 'Agent panel' });
const project = (page: Page) => page.getByRole('complementary', { name: 'Project panel' });
const lessons = (page: Page) => page.getByRole('complementary', { name: 'Lessons' });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('lumen-mock:banner', 'false');
  });
  await page.goto('/');
  await expect(box(page)).toBeFocused();
});

test('start', async ({ page }) => {
  await shot(page, 'start');
});

test('work', async ({ page }) => {
  await run(page, 'ls', 'git status', 'gti status');
  await page.keyboard.type('git commit -m');
  await page.keyboard.press('Escape');
  await shot(page, 'work');
});

test('suggestions', async ({ page }) => {
  await run(page, 'git status');
  await page.keyboard.type('git ');
  await expect(page.getByRole('option', { name: /^commit/ })).toBeVisible();
  await shot(page, 'suggestions');
});

test('explain', async ({ page }) => {
  await page.keyboard.type('git commit -a -m "Fix the login page"');
  await page.keyboard.press('Escape');
  await palette(page, 'explain', 'Explain this command');
  await expect(page.getByRole('dialog', { name: 'What this command does' })).toBeVisible();
  await shot(page, 'explain');
});

test('danger', async ({ page }) => {
  await run(page, 'ls');
  await page.keyboard.type('rm -rf ~');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('danger-dialog')).toBeVisible();
  await shot(page, 'danger');
});

test('builder', async ({ page }) => {
  await palette(page, 'builder', 'Command builder…');
  const builder = page.getByRole('dialog', { name: 'Command builder' });
  await expect(builder.getByRole('textbox')).toBeFocused();
  await page.keyboard.type('git\n');
  await builder.getByRole('button', { name: /^commit/ }).click();
  await builder.getByRole('checkbox', { name: /--all/ }).check();
  await builder.getByRole('checkbox', { name: /--message/ }).check();
  await builder.getByLabel('Value for -m').fill('Fix the login page');
  await shot(page, 'builder');
});

test('palette', async ({ page }) => {
  await run(page, 'git status');
  const mac = await page.evaluate(() => navigator.userAgent.includes('Mac'));
  await page.keyboard.press(mac ? 'Meta+K' : 'Control+Shift+P');
  await expect(page.getByLabel('Search commands')).toBeFocused();
  await shot(page, 'palette');
});

test('history', async ({ page }) => {
  await palette(page, 'history', 'Command history');
  await shot(page, 'history');
});

test('panes', async ({ page }) => {
  await run(page, 'git status');
  await palette(page, 'split right', 'Split right');
  await still(page);
  await page.keyboard.type('pnpm dev\n');
  await still(page);
  await palette(page, 'split down', 'Split down');
  await still(page);
  await page.keyboard.type('git log\n');
  await shot(page, 'panes');
});

test('lessons', async ({ page }) => {
  await run(page, 'ls', 'git status');
  await button(page, 'Lessons').click();
  await still(page);
  for (const course of [/^Claude Code from zero/, /^How your computer works/]) {
    await lessons(page).getByRole('button', { name: course }).click();
    await still(page);
  }
  await shot(page, 'lessons');
});

test('lesson', async ({ page }) => {
  await run(page, 'ls', 'git status');
  await button(page, 'Lessons').click();
  await lessons(page)
    .getByRole('button', { name: /Files, folders/ })
    .click();
  const step = (n: number) => lessons(page).getByRole('region', { name: `Step ${String(n)}` });
  await step(1).getByRole('button', { name: 'Next' }).click();
  await step(2)
    .getByRole('button', { name: /holiday photo/ })
    .click();
  await still(page);
  await shot(page, 'lesson');
});

test('agent', async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 860 });
  await palette(page, 'agent panel', 'Agent panel (runs Claude Code)');
  await agent(page).getByRole('button', { name: 'Turn on AI' }).click();
  await agent(page).getByRole('button', { name: 'Start a session' }).click();
  const message = page.getByLabel('Message to the agent');
  await expect(message).toBeFocused();
  await message.fill('Fix the failing test');
  await message.press('Enter');
  await expect(page.getByRole('region', { name: 'The agent asks' })).toBeVisible();
  await agent(page).getByRole('button', { name: 'Make the panel wide' }).click();
  await shot(page, 'agent');
});

test('git', async ({ page }) => {
  await run(page, 'git status');
  await palette(page, 'git panel', 'Git panel');
  await project(page)
    .getByRole('button', { name: /^changed TabStrip/ })
    .click();
  await shot(page, 'git');
});

test('docker', async ({ page }) => {
  await run(page, 'ls', 'git status');
  await palette(page, 'docker', 'Docker panel');
  await expect(project(page).getByRole('region', { name: 'Containers' })).toBeVisible();
  await shot(page, 'docker');
});

test('ai', async ({ page }) => {
  await palette(page, 'ask ai for', 'Ask AI for a command');
  await page.keyboard.press('Enter');
  await page.getByRole('switch', { name: 'Let me ask an AI' }).click();
  await page.getByLabel('Paste your AI key').fill('GEMINI_API_KEY=AQ.good-0123456789abcdef');
  await page.keyboard.press('Enter');
  await expect(page.getByText('It works. Google Gemini answers')).toBeVisible();
  await button(page, 'Close settings').click();
  await palette(page, 'ask ai for', 'Ask AI for a command');
  await page
    .getByLabel('What do you want to do?')
    .fill('commit everything, my password=hunter2 is in .env');
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Text to send')).toBeVisible();
  await shot(page, 'ai');
});

for (const theme of ['minimal-light', 'sun', 'eclipse', 'midnight']) {
  test.describe(() => {
    test.use({ storageState: look('minimal', theme, { skill: 'beginner' }) });
    test(theme, async ({ page }) => {
      await shot(page, `theme-${theme}`);
    });
  });
}

test.describe(() => {
  test.use({
    storageState: look('minimal', 'own-1', { ownThemes: [own], skill: 'intermediate' }),
  });
  test('editor', async ({ page }) => {
    await button(page, 'Settings').click();
    await button(page, 'Edit Moss').click();
    await page.getByRole('group', { name: /^Edit/ }).evaluate((e) => {
      e.scrollIntoView({ block: 'end' });
    });
    await shot(page, 'theme-editor');
  });
});

/** A short film from single pictures, each with the time it stays. Needs `ffmpeg`. */
test.describe('demo', () => {
  test.use({ viewport: { width: 1100, height: 720 }, deviceScaleFactor: 1.5 });
  test('demo', async ({ page }, info) => {
    const dir = info.outputPath('frames');
    mkdirSync(dir, { recursive: true });
    const list: string[] = [];
    const frame = async (seconds: number) => {
      const file = `${dir}/${String(list.length).padStart(4, '0')}.png`;
      await page.screenshot({ path: file });
      list.push(`file '${file}'\nduration ${String(seconds)}`);
    };
    const type = async (text: string) => {
      for (const key of text) {
        await page.keyboard.type(key);
        await page.waitForTimeout(60);
        await frame(0.08);
      }
    };
    const enter = async (seconds: number) => {
      await page.keyboard.press('Enter');
      await still(page);
      await frame(seconds);
    };

    await still(page);
    await frame(1.6);
    await type('git st');
    await still(page);
    await frame(1.4);
    await page.keyboard.press('Tab');
    await still(page);
    await frame(0.6);
    await page.keyboard.press('Escape');
    await enter(2);
    await type('gti status');
    await page.keyboard.press('Escape');
    await enter(2.4);
    await button(page, 'Use git status').click();
    await still(page);
    await frame(1.4);
    await page.keyboard.press('Meta+A');
    await page.keyboard.press('Backspace');
    await type('rm -rf ~');
    await page.keyboard.press('Escape');
    await enter(3);
    await page.getByRole('button', { name: 'Cancel' }).click();
    await still(page);
    await page.keyboard.press('Meta+A');
    await page.keyboard.press('Backspace');
    await button(page, 'Lessons').click();
    await still(page);
    await frame(1.4);
    await lessons(page)
      .getByRole('button', { name: /Files, folders/ })
      .click();
    await still(page);
    await frame(3);
    await button(page, 'Close lessons').click();
    await button(page, 'Settings').click();
    await still(page);
    for (const theme of ['Sun', 'Eclipse', 'Midnight', 'Minimal']) {
      await page
        .getByRole('radiogroup', { name: 'Theme' })
        .getByRole('radio', { name: theme, exact: true })
        .click();
      await still(page);
      await frame(1.1);
    }

    const last = list.at(-1)?.split('\n')[0] ?? '';
    writeFileSync(`${dir}/list.txt`, `${list.join('\n')}\n${last}\n`);
    execFileSync('ffmpeg', [
      ...['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', `${dir}/list.txt`],
      '-vf',
      'fps=12,scale=1000:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128[p];[b][p]paletteuse=dither=none:diff_mode=rectangle',
      `${OUT}/demo.gif`,
    ]);
  });
});
