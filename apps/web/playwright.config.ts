import { defineConfig, devices } from "@playwright/test";

/**
 * Smoke tests. By default they run against a production build started on
 * port 3100 (`npm run build` first). Set E2E_BASE_URL to test another server,
 * and PLAYWRIGHT_CHANNEL (e.g. "chrome", "msedge") to use an installed browser
 * instead of downloading Playwright's Chromium.
 */
const port = Number(process.env.E2E_PORT ?? 3100);
const baseURL = process.env.E2E_BASE_URL ?? `http://localhost:${port}`;
const channel = process.env.PLAYWRIGHT_CHANNEL || undefined;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? "github" : "list",
  // Generous assertion timeout: the suite shares one machine with the API under test.
  expect: { timeout: 10_000 },
  use: {
    baseURL,
    trace: "retain-on-failure",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], channel }, testIgnore: /responsive\.spec\.ts/ },
    {
      name: "mobile-360",
      use: { ...devices["Pixel 7"], viewport: { width: 360, height: 780 }, channel },
      testMatch: /responsive\.spec\.ts/,
    },
  ],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: `npx next start -p ${port}`,
        url: `${baseURL}/robots.txt`,
        reuseExistingServer: true,
        timeout: 60_000,
      },
});
