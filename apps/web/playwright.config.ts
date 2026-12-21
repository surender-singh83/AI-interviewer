import { defineConfig, devices } from '@playwright/test';

// F13-S6 — browser E2E against the real API with the demo AI (LLM_PROVIDER=demo: no network, no
// cost). Locally, start Postgres/Redis/Mailpit (`docker compose up -d`); the servers below start
// unless already running. Invite emails are read from Mailpit (MAILPIT_URL).
const WEB = process.env.E2E_WEB_URL ?? 'http://localhost:3000';
const API = process.env.E2E_API_URL ?? 'http://localhost:4000';

export default defineConfig({
  testDir: './e2e',
  timeout: 180_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: WEB,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    // Use an installed browser locally (E2E_BROWSER_CHANNEL=msedge|chrome); CI installs Chromium.
    channel: process.env.E2E_BROWSER_CHANNEL || undefined,
  },
  projects: [
    { name: 'smoke', grep: /@smoke/, use: { ...devices['Desktop Chrome'] } },
    { name: 'full', grepInvert: /@smoke/, use: { ...devices['Desktop Chrome'] } },
  ],
  webServer: [
    {
      command: 'pnpm --filter api exec tsx src/server.ts',
      url: `${API}/health/ready`,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      env: { LLM_PROVIDER: 'demo' },
      cwd: '../..',
    },
    {
      command: process.env.CI ? 'pnpm --filter web start' : 'pnpm --filter web dev',
      url: `${WEB}/login`,
      reuseExistingServer: !process.env.CI,
      timeout: 180_000,
      cwd: '../..',
    },
  ],
});
