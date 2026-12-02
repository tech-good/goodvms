import { defineConfig, devices, type PlaywrightTestConfig } from "@playwright/test";
import base from "./playwright.config";

// DEMO-7: the app as a demo (VMS_DEMO=1), on its own port, seeded with the
// demo's data; every page, email and download must carry the demo label.
// Run with `npm run test:demo` after `npm run build` and `npm run db:test:up`.
const PORT = 18310;
type WebServer = NonNullable<Exclude<PlaywrightTestConfig["webServer"], unknown[]>>;
const server = base.webServer as WebServer;
const env = { ...server.env, APP_ORIGIN: `http://localhost:${PORT}`, PORT: String(PORT), VMS_DEMO: "1" };
const chrome = process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {};
export default defineConfig({
  ...base,
  testDir: "tests/demo",
  timeout: 240_000,
  use: { ...base.use, baseURL: env.APP_ORIGIN },
  projects: [{ name: "desktop", use: { ...devices["Desktop Chrome"], launchOptions: chrome } }],
  webServer: { ...server, env, url: `${env.APP_ORIGIN}/api/health` },
});
