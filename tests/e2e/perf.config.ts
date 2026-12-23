import { defineConfig } from '@playwright/test';
import base from './playwright.config.js';

const PORT = 1422;

/** Keys and frames, measured in the built UI with the mock core. One test at a time. */
export default defineConfig({
  ...base,
  testDir: './perf',
  testIgnore: [],
  outputDir: './results/perf',
  retries: 0,
  workers: 1,
  timeout: 120_000,
  use: { ...base.use, baseURL: `http://localhost:${String(PORT)}` },
  webServer: {
    command: `pnpm exec vite build --logLevel warn --outDir ../tests/e2e/results/perf-ui --emptyOutDir && pnpm exec vite preview --outDir ../tests/e2e/results/perf-ui --port ${String(PORT)} --strictPort`,
    cwd: '../../ui',
    env: { VITE_LUMEN_MOCK_CORE: '1' },
    url: `http://localhost:${String(PORT)}`,
    reuseExistingServer: false,
  },
});
