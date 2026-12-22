import { defineConfig, devices } from '@playwright/test';

try {
  process.loadEnvFile('.env');
} catch {
  /* no .env */
}
if (process.env.APP_ENV === 'prd') {
  throw new Error(
    'Refusing to run the data-creating e2e suites against production. Point them at local or stage (APP_ENV=local|stage).',
  );
}

export default defineConfig({
  testDir: './e2e',
  timeout: 240_000,
  expect: { timeout: 60_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'e2e/report' }]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3000',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects:
    process.env.NEXT_PUBLIC_DEV_AUTH_BYPASS === 'true'
      ? [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }]
      : [
          { name: 'setup', testMatch: /auth\.setup\.ts/ },
          {
            name: 'chromium',
            use: { ...devices['Desktop Chrome'], storageState: 'e2e/.auth/user.json' },
            dependencies: ['setup'],
          },
        ],
});
