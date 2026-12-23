import { defineConfig, devices } from '@playwright/test';

const ci = Boolean(process.env.CI);
const viewport = { width: 1280, height: 800 };
export default defineConfig({
  testMatch: '*.spec.mjs',
  outputDir: '../../dist/browser-tests',
  globalSetup: './setup.mjs',
  fullyParallel: true,
  forbidOnly: ci,
  // Never retried: a shortcut or a save that only works the second time is a bug.
  retries: 0,
  // Studio paints on every core too, so more workers than this only get in each other's way.
  workers: ci ? 2 : 4,
  // Generous, because drawing in software on a busy machine is slow. Passing tests don't wait for it.
  timeout: 120000,
  expect: { timeout: 30000 },
  reporter: ci ? [['github'], ['list']] : 'list',
  use: { screenshot: 'only-on-failure', trace: ci ? 'retain-on-failure' : 'off' },
  projects: [
    {
      name: 'chromium',
      // The full browser uses the real graphics chip. Without one, as in CI, it draws in software.
      use: { ...devices['Desktop Chrome'], viewport, channel: 'chromium', launchOptions: { args: ['--enable-unsafe-swiftshader'] } },
    },
    { name: 'firefox', use: { ...devices['Desktop Firefox'], viewport } },
    { name: 'webkit', use: { ...devices['Desktop Safari'], viewport } },
  ],
});
