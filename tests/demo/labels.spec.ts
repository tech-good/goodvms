import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { parseKeyFile } from "../../src/crypto/keys";
import { seedDemo } from "../../src/data/demo-seed";
import { code, emailTo, linkIn, OWNER, PASSWORD, resetData, secretFrom, test } from "../e2e/support";

// DEMO-7: on the demo's own data, every page a visitor, a volunteer and an
// admin opens says it's a demo, as does every email and download (DEMO-4).

const ORIGIN = "http://localhost:18310";
const MAILPIT = "http://127.0.0.1:58025/api/v1";

// Leave the shared test database as the other suites expect it: a demo's
// marker would stop a real installation's server from starting on it (DEMO-5).
test.afterAll(async () => {
  await resetData();
});

async function labelled(page: Page, where: string) {
  await expect(page.getByRole("region", { name: "Demo" }), `banner on ${where}`).toBeVisible();
  expect(await page.title(), `tab on ${where}`).toMatch(/^\[DEMO\] /);
  expect(await page.locator('meta[name="robots"]').first().getAttribute("content"), `robots on ${where}`).toContain("noindex");
}

test("DEMO-4, DEMO-7: every page, email and download of the demo is labelled", async ({ page, browser }) => {
  process.env.VMS_DEMO = "1";
  await resetData();
  await fetch(`${MAILPIT}/messages`, { method: "DELETE" });
  const keys = parseKeyFile(readFileSync(path.resolve(__dirname, "../../test-results/e2e-keys.json"), "utf8"));
  await seedDemo(OWNER.db, keys, ORIGIN);

  // A visitor.
  for (const p of ["/", "/events", "/programmes", "/sign-in", "/sign-up", "/team/sign-in", "/check-in"]) {
    await page.goto(p);
    await labelled(page, p);
  }
  await page.goto("/events");
  await page.getByRole("main").getByRole("link", { name: "Beach clean-up" }).first().click();
  await labelled(page, "an event's page");
  await page.goto("/programmes");
  await page.getByRole("main").getByRole("link", { name: "Befriending visits" }).click();
  await labelled(page, "a programme's page");
  expect(await (await page.request.get("/robots.txt")).text()).toContain("Disallow: /");

  // A volunteer, signed in by email from the test inbox.
  const v = await (await browser.newContext({ extraHTTPHeaders: { "X-Forwarded-For": "198.18.90.2" } })).newPage();
  await v.goto("/sign-in");
  await v.getByLabel("Email address").fill("tom.becker@volunteers.test");
  await v.getByRole("button", { name: "Email me a link" }).click();
  await v.goto(linkIn(await emailTo("tom.becker@volunteers.test", /Your sign-in link/)));
  await v.getByRole("button", { name: "Continue" }).click();
  await v.waitForURL(/\/me/);
  await labelled(v, "/me");
  const [mine] = await Promise.all([v.waitForEvent("download"), v.getByRole("link", { name: "Download my data (JSON)" }).click()]);
  expect(mine.suggestedFilename()).toMatch(/^DEMO-my-volunteer-data-/);
  const json = readFileSync(await mine.path(), "utf8");
  expect(Object.keys(JSON.parse(json))[0]).toBe("demo");
  expect(json.split("\n")[1]).toContain("DEMO");

  // An admin, set up with the first-run link as the person trying the demo would.
  const link = execFileSync("node", ["dist/cli.mjs", "setup-link"], { env: { ...process.env, APP_ORIGIN: ORIGIN, DATABASE_URL: "postgres://vms_app:test-app@127.0.0.1:55432/vms" } }).toString().match(/https?:\/\/\S+\/setup\/\S+/)![0];
  await page.goto(link);
  await labelled(page, "set-up");
  await page.getByLabel("Full name").fill("Demo Admin");
  await page.getByLabel("Email address").fill("admin@givingcharity.test");
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  const secret = await secretFrom(page);
  await page.getByLabel("Code from your authenticator app").fill(code(secret));
  await page.getByRole("button", { name: "Confirm" }).click();
  await page.getByRole("link", { name: "I've saved them: continue" }).click();
  for (const p of ["/team", "/team/events", "/team/programmes", "/team/volunteers", "/team/follow-up", "/team/reports", "/team/announcements", "/team/members", "/team/settings", "/team/audit", "/team/account"]) {
    await page.goto(p);
    await labelled(page, p);
  }
  await expect(page.getByText("Tom Becker")).toHaveCount(0);
  await page.goto("/team/follow-up");
  await expect(page.getByRole("region", { name: /To follow up/ }).getByText("Tom Becker")).toBeVisible();
  await page.goto("/team/events?when=past");
  await page.getByRole("link", { name: "Saturday food distribution" }).first().click();
  await page.waitForURL(/\/team\/events\/[0-9a-f-]{36}$/);
  await labelled(page, "a team event");
  const event = page.url();
  for (const sub of ["/roster", "/certificates", "/message"]) {
    await page.goto(event + sub);
    await labelled(page, sub);
  }
  // A certificate: named and watermarked as a demo's.
  await page.goto(event + "/certificates");
  const certificate = await page.locator('a[href^="/team/certificates/"]').first().getAttribute("href");
  const pdf = await page.request.get(certificate!);
  expect(pdf.headers()["content-disposition"]).toContain('filename="DEMO-certificate-');
  expect((await pdf.body()).toString("latin1")).toContain("[DEMO]");
  // The volunteers' export, with the admin's fresh code from set-up.
  const exported = await page.request.get("/team/volunteers/export");
  expect(exported.headers()["content-disposition"]).toContain('filename="DEMO-volunteers-');
  expect(Object.keys(await exported.json())[0]).toBe("demo");

  // Every email in the test inbox.
  const { messages } = (await (await fetch(`${MAILPIT}/messages`)).json()) as { messages: { ID: string; Subject: string }[] };
  expect(messages.length).toBeGreaterThan(0);
  for (const m of messages) {
    expect(m.Subject, "email subject").toMatch(/^\[DEMO\] /);
    const full = (await (await fetch(`${MAILPIT}/message/${m.ID}`)).json()) as { Text: string };
    expect(full.Text.split("\n")[0], `first line of "${m.Subject}"`).toContain("[DEMO]");
  }
});
