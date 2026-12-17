import { defineConfig, devices } from '@playwright/test';
import { HARNESS_PORT, HARNESS_URL } from './tests/e2e/helpers/harness-url.js';

/**
 * Runtime placement benchmark (kehto/web#568). Not part of `pnpm test:e2e`:
 * run it with `pnpm bench:runtime-placement` after `pnpm build`. It runs full
 * Chromium (the `chromium` channel, new headless mode, not the headless shell)
 * without a window; set BENCH_HEADED=1 to watch it.
 */
export default defineConfig({
  testDir: './tests/bench',
  testMatch: /.*\.bench\.ts$/,
  workers: 1,
  timeout: 0,
  reporter: 'list',
  use: { baseURL: HARNESS_URL },
  projects: [{
    name: 'chromium',
    use: { ...devices['Desktop Chrome'], channel: 'chromium', headless: process.env.BENCH_HEADED !== '1' },
  }],
  webServer: [{
    command: `pnpm --filter @test/harness exec vite preview --port ${HARNESS_PORT} --strictPort`,
    url: HARNESS_URL,
    reuseExistingServer: true,
    timeout: 60000,
  }],
});
