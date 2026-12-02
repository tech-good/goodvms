import { defineConfig, devices } from "@playwright/test";
import base from "./playwright.config";

// Screenshots for docs/guide: the same app and test services as the
// end-to-end tests, at a desktop and a phone size. Run with
// `npm run guide:screenshots` after `npm run build` and `npm run db:test:up`.
/** Google Chrome itself, when CHROME_PATH names it, as for the end-to-end tests. */
const chrome = process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {};
export default defineConfig({
  ...base,
  testDir: "tests/guide",
  timeout: 300_000,
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 }, launchOptions: chrome } },
    { name: "mobile", use: { ...devices["Pixel 7"], launchOptions: chrome } },
  ],
});
