import { defineConfig, devices } from '@playwright/test';
import { REAL_STACK } from './e2e/real-stack-ports.mjs';

/*
 * The browser journeys drive the shipped web build against a real clio-agent
 * (CLIO_AGENT_CHECKOUT, pinned in CI) whose model is clio-agent's scripted
 * OpenAI-compatible server. See e2e/real-stack.mjs.
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  // One agent and one scripted model serve every journey; each journey replaces
  // the model's script, so journeys run one at a time.
  workers: 1,
  forbidOnly: true,
  retries: 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  timeout: 120_000,
  expect: { timeout: 20_000 },
  use: {
    baseURL: `http://127.0.0.1:${REAL_STACK.uiPort}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: [
    {
      command: 'node e2e/real-stack.mjs',
      url: REAL_STACK.readyUrl,
      reuseExistingServer: false,
      // A cold agent start installs its marketplace and starts clio-core.
      timeout: 420_000,
      stdout: 'pipe',
      stderr: 'pipe',
      gracefulShutdown: { signal: 'SIGTERM', timeout: 35_000 },
    },
    {
      command: `pnpm exec vite preview --host 127.0.0.1 --port ${REAL_STACK.uiPort} --strictPort`,
      port: REAL_STACK.uiPort,
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        acceptDownloads: true,
        // Chromium's own beeping microphone, allowed as a person would: journey-voice-tab.
        launchOptions: {
          args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
        },
      },
    },
    // Only the containment proof runs in the other engines: it is about the engine.
    {
      name: 'firefox',
      testMatch: 'view-containment.spec.ts',
      use: { ...devices['Desktop Firefox'] },
    },
    {
      name: 'webkit',
      testMatch: 'view-containment.spec.ts',
      use: { ...devices['Desktop Safari'] },
    },
  ],
});