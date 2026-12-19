import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig, devices } from '@playwright/test';

const e2eDir = join(tmpdir(), 'maplestack-e2e');
const port = 4173;
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: './tests/e2e',
  globalTeardown: './tests/e2e/global-teardown.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: 'list',
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: {
    command: 'npm run build && node scripts/e2e-server.ts',
    url: `${baseURL}/api/health`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      NODE_ENV: 'test',
      HOST: '127.0.0.1',
      PORT: String(port),
      DATABASE_PATH: join(e2eDir, 'e2e.db'),
      APP_SECRET: 'e2e-app-secret-0123456789abcdefghijklmnopqrstuvwxyz',
      APP_BASE_URL: baseURL,
      ADMIN_EMAILS: 'staff@example.com',
      E2E_MAIL_SINK: join(e2eDir, 'emails.jsonl'),
    },
  },
});
