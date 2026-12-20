import { defineConfig } from '@playwright/test';

const port = Number(process.env.E2E_PORT ?? 5100);

export default defineConfig({
  testDir: 'tests',
  // The tests share one server and database, and sign up their own users.
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${port}`,
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
  webServer: {
    command: 'npx tsx server.ts',
    // A public page: the API needs a session.
    url: `http://localhost:${port}/credits`,
    // Seeding the dataset takes a while.
    timeout: 180_000,
    reuseExistingServer: false,
    stdout: 'pipe',
  },
});
