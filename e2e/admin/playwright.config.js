// @ts-check
const { defineConfig, devices } = require('@playwright/test');

// Staff and server are in the same city (TIME_ZONE of the API), wherever the tests run.
const CITY_TIME = 'Asia/Kolkata';
process.env.TZ = CITY_TIME;

module.exports = defineConfig({
  testDir: './tests',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  use: {
    baseURL: process.env.ADMIN_URL || 'http://localhost:4173',
    timezoneId: CITY_TIME,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    video: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } }],
});
