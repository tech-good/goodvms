import { expect } from "@playwright/test";
import { sql } from "drizzle-orm";
import { OWNER, PASSWORD, code, createFirstAdmin, setUpCode, emailTo, linkIn, publishNotice, resetData, secretFrom, newVisitor, test } from "./support";

test.beforeEach(resetData);

test("STF-1, AUTH-1, AUTH-3, AUTH-7: the first admin sets up, signs out, and signs back in with a code @browsers", async ({ page }) => {
  const secret = await createFirstAdmin(page);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL("/");

  await page.goto("/team/sign-in");
  await page.getByLabel("Email address").fill("rosa@example.org");
  await page.getByLabel("Password").fill("not the password");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.locator("form [role=alert]")).toHaveText("That email address and password don't match an account.");

  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Continue" }).click();
  // The very code used at set-up: refused, even if a new 30-second step has begun since.
  await page.getByLabel(/Code from your authenticator app/).fill(setUpCode(secret));
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("That code isn't right. Check your app and try again.")).toBeVisible();
  await page.getByLabel(/Code from your authenticator app/).fill(code(secret, 1));
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Team", exact: true })).toBeVisible();
});

test("STF-2, STF-5, SESS-2: an admin invites staff after a fresh code; the new member joins", async ({ page, browser }) => {
  const secret = await createFirstAdmin(page);
  await OWNER.db.execute(sql`UPDATE sessions SET last_step_up_at = now() - interval '20 minutes'`);

  await page.goto("/team/members");
  await page.getByLabel("Full name").fill("Kofi Mensah");
  await page.getByLabel("Email address").fill("kofi@example.org");
  await page.getByRole("button", { name: "Send invitation" }).click();
  await expect(page.getByRole("heading", { name: "Confirm it's you" })).toBeVisible();
  await page.getByLabel(/Code from your authenticator app/).fill(code(secret, 1));
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page).toHaveURL("/team/members");
  await page.getByLabel("Full name").fill("Kofi Mensah");
  await page.getByLabel("Email address").fill("kofi@example.org");
  await page.getByRole("button", { name: "Send invitation" }).click();
  await expect(page.getByText("Invitation sent.")).toBeVisible();

  const invitation = linkIn(await emailTo("kofi@example.org", /invited/));
  const kofi = await (await newVisitor(browser)).newPage();
  await kofi.goto(invitation);
  await expect(kofi.getByText("You've been invited as staff.", { exact: false })).toBeVisible();
  await kofi.getByLabel("Password").fill("password123");
  await kofi.getByRole("button", { name: "Set password" }).click();
  await expect(kofi.getByText("That password is too easy to guess.", { exact: false })).toBeVisible();
  await kofi.getByLabel("Password").fill("kettle orchard semaphore");
  await kofi.getByRole("button", { name: "Set password" }).click();
  const kofiSecret = await secretFrom(kofi);
  await kofi.getByLabel("Code from your authenticator app").fill(code(kofiSecret));
  await kofi.getByRole("button", { name: "Confirm" }).click();
  await expect(kofi.getByRole("listitem")).toHaveCount(10);
  await kofi.getByRole("link", { name: "I've saved them: continue" }).click();
  await expect(kofi.getByText("Signed in as staff.")).toBeVisible();
  // Staff don't manage the team.
  await expect(kofi.getByRole("link", { name: "Team members" })).toHaveCount(0);
  expect((await kofi.goto("/team/members"))!.status()).toBe(404);

  await emailTo("rosa@example.org", /new team member joined/);
  await page.reload();
  await expect(page.getByRole("cell", { name: /Kofi Mensah/ })).toBeVisible();
});

test("STF-4: the last admin can't demote themselves", async ({ page }) => {
  await createFirstAdmin(page);
  await page.goto("/team/members");
  await page.getByLabel("Role").first().selectOption("staff");
  await page.getByRole("button", { name: "Change role" }).click();
  await expect(page.locator("form [role=alert]")).toHaveText("There must always be at least one admin.");
});

test("SESS-4: a team member is warned before an idle sign-out, and can keep working @browsers", async ({ page }) => {
  await page.clock.install();
  await createFirstAdmin(page);
  await page.goto("/team");
  // 29 minutes pass without activity.
  await OWNER.db.execute(sql`UPDATE sessions SET last_active_at = now() - interval '29 minutes'`);
  const dialog = page.getByRole("dialog", { name: "Still there?" });
  // The warning's timer starts once the page is interactive; if that comes
  // after the clock moves on, moving it on again reaches the timer. The
  // server says how long is left either way.
  await expect(async () => {
    await page.clock.fastForward("28:05");
    await expect(dialog).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  // While the warning shows, the page waits for the end; it doesn't keep asking the server.
  let checks = 0;
  page.on("request", (r) => {
    if (r.url().endsWith("/api/session")) checks++;
  });
  await page.waitForTimeout(1_500);
  expect(checks).toBeLessThanOrEqual(1);
  await dialog.getByRole("button", { name: "Keep working" }).click();
  await expect(dialog).toBeHidden();
  const [row] = (await OWNER.db.execute<{ idle: number }>(sql`SELECT extract(epoch FROM now() - last_active_at)::int AS idle FROM sessions`)).rows;
  expect(row!.idle).toBeLessThan(10);
});

test("PRV-1, VOL-2: publishing a notice opens sign-up", async ({ page }) => {
  await page.goto("/sign-up");
  await expect(page.getByText("Sign-up isn't open yet.", { exact: false })).toBeVisible();
  await createFirstAdmin(page);
  await publishNotice(page);
  await page.goto("/sign-up");
  await expect(page.getByRole("heading", { name: "Privacy notice, version 1" })).toBeVisible();
});

test("ACC-1: team pages answer not found to visitors", async ({ page }) => {
  for (const path of ["/team", "/team/members", "/team/settings", "/team/account", "/me"]) {
    expect((await page.goto(path))!.status(), path).toBe(404);
  }
});
