import { defineConfig } from '@playwright/test';
import base, { look } from './playwright.config.js';

/** Takes the pictures of the README (`pnpm pictures`): the real interface with the mock core's sample data. */
export default defineConfig({
  ...base,
  testDir: './pictures',
  testIgnore: [],
  outputDir: './results/pictures',
  retries: 0,
  workers: 3,
  timeout: 90_000,
  use: {
    ...base.use,
    storageState: look('minimal', 'minimal', { skill: 'beginner' }),
    viewport: { width: 1200, height: 750 },
    deviceScaleFactor: 2,
    // Text is drawn the same way every time.
    launchOptions: { args: ['--disable-gpu', '--disable-3d-apis'] },
  },
});
