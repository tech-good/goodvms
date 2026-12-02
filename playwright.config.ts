import { defineConfig, devices } from "@playwright/test";

// End-to-end tests (QLT-4): every journey through a real browser, against
// the built app and worker. Needs `npm run build` and `npm run db:test:up`.

const PORT = 18300;
const env = {
  APP_ORIGIN: `http://localhost:${PORT}`,
  ALLOW_INSECURE_HTTP: "local-testing",
  HOST: "127.0.0.1",
  PORT: String(PORT),
  TRUSTED_PROXIES: "127.0.0.1,::1",
  DATABASE_URL: "postgres://vms_app:test-app@127.0.0.1:55432/vms",
  MIGRATION_DATABASE_URL: "postgres://vms_owner:test-owner@127.0.0.1:55432/vms",
  SMTP_HOST: "127.0.0.1",
  SMTP_PORT: "51025",
  SMTP_TLS: "off",
  MAIL_FROM: "volunteer@localhost",
  NODE_ENV: "production",
};

/** Google Chrome itself, when CHROME_PATH names it (CI and local runs); otherwise Playwright's Chromium. Only for the Chrome projects. */
const chrome = process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {};

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  globalSetup: "./tests/e2e/global-setup.ts",
  use: {
    baseURL: env.APP_ORIGIN,
    trace: "retain-on-failure",
  },
  // QLT-2: everything in Chrome on desktop and phone; the core journeys,
  // tagged @browsers, in Firefox and WebKit (Safari), on desktop and iPhone.
  // CI runs desktop and phone, in Google Chrome; Firefox and WebKit run
  // locally before each release (README).
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], launchOptions: chrome } },
    { name: "phone", use: { ...devices["Pixel 7"], launchOptions: chrome } },
    { name: "firefox", grep: /@browsers/, use: { ...devices["Desktop Firefox"] } },
    { name: "webkit", grep: /@browsers/, use: { ...devices["Desktop Safari"] } },
    { name: "iphone", grep: /@browsers/, use: { ...devices["iPhone 15"] } },
  ],
  webServer: {
    command: "sh tests/e2e/serve.sh",
    url: `${env.APP_ORIGIN}/api/health`,
    env,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
