import { defineConfig } from '@playwright/test';

/** The same port as the design server (see CLAUDE.md), which is reused when it runs. */
const PORT = 1421;
const ci = process.env.CI !== undefined;

export const look = (name: string, theme: string, more: object = {}) => ({
  cookies: [],
  origins: [
    {
      origin: `http://localhost:${String(PORT)}`,
      localStorage: [
        { name: 'lumen-mock:settings', value: JSON.stringify({ look: name, theme, ...more }) },
      ],
    },
  ],
});

/** The UI with the mock core: no Rust and no real shell. */
export default defineConfig({
  testDir: '.',
  testIgnore: ['perf/**', 'pictures/**'], // these have a config of their own
  outputDir: './results',
  forbidOnly: ci,
  retries: ci ? 1 : 0,
  // Every test has its own page and storage.
  fullyParallel: true,
  workers: ci ? 2 : 4,
  reporter: 'list',
  use: {
    baseURL: `http://localhost:${String(PORT)}`,
    actionTimeout: 5000,
    // These tests look at the plain terminal; the notebook page has its own (notebook.spec.ts).
    storageState: look('classic', 'minimal'),
    viewport: { width: 1200, height: 800 },
    // CI downloads Chromium; elsewhere the installed Chrome is used.
    ...(ci ? {} : { channel: 'chrome' }),
  },
  webServer: {
    command: `pnpm --filter @lumen/ui exec vite --port ${String(PORT)}`,
    env: { VITE_LUMEN_MOCK_CORE: '1' },
    url: `http://localhost:${String(PORT)}`,
    reuseExistingServer: !ci,
  },
});
