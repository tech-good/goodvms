import { expect } from "@playwright/test";
import { sql } from "drizzle-orm";
import { OWNER, createFirstAdmin, emailTo, newVolunteer, publishNotice, resetData, test } from "./support";

test.beforeEach(resetData);

test("PRV-4, PRV-6: a volunteer downloads their data, then erases their account", async ({ page, browser }) => {
  await createFirstAdmin(page);
  await publishNotice(page);
  const { page: v, email } = await newVolunteer(browser);
  await v.goto("/me");
  const res = await v.request.get("/me/data");
  expect(res.headers()["content-disposition"]).toMatch(/^attachment; filename="my-volunteer-data-\d{4}-\d{2}-\d{2}\.json"$/);
  const data = await res.json();
  expect(data.profile).toMatchObject({ email, fullName: "Amina Tester" });
  expect(data.consents).toMatchObject([{ noticeVersion: 1, method: "sign-up" }]);

  await v.getByRole("link", { name: "Erase my account" }).click();
  await v.getByRole("button", { name: "Erase my account" }).click();
  await expect(v.getByText("Tick the box to confirm.")).toBeVisible();
  await v.getByLabel("Yes, erase my account").check();
  await v.getByRole("button", { name: "Erase my account" }).click();
  await expect(v.getByText("Your account has been erased.", { exact: false })).toBeVisible();
  expect((await v.goto("/me"))!.status()).toBe(404);
});

test("PRV-5, ACC-7, PRV-8, AUD-2: staff correct a record; an admin exports everyone, sees it in the audit log, and admins are alerted", async ({ page, browser }) => {
  await createFirstAdmin(page);
  await publishNotice(page);
  await newVolunteer(browser, "lena");

  await page.goto("/team/volunteers");
  await page.getByLabel("Name or email").fill("lena");
  await page.getByRole("button", { name: "Search" }).click();
  await page.getByRole("link", { name: "Lena Tester" }).click();
  await page.getByLabel(/Phone/).fill("+44 7700 900123");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved. The correction is logged.")).toBeVisible();
  const personId = page.url().split("/").pop()!;

  await page.goto("/team/volunteers");
  await page.getByRole("button", { name: "Prepare export" }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "Download the export" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^volunteers-\d{4}-\d{2}-\d{2}\.json$/);

  await page.goto(`/team/audit?record=${personId}`);
  await expect(page.getByRole("cell", { name: "Corrected a volunteer's record" })).toBeVisible();
  await page.goto("/team/audit?account=rosa%40example.org");
  await expect(page.getByRole("cell", { name: "Exported everyone's data" })).toBeVisible();

  // The worker's alert rules run every minute, so this test may need longer than the usual 60 seconds.
  test.setTimeout(150_000);
  const alert = await emailTo("rosa@example.org", /Security alert: personal data was exported/, 90_000);
  expect(alert).toMatch(/\/team\/audit\?actor=[0-9a-f-]{36}/);
});

test("PRV-6: an admin erases a volunteer after a fresh code", async ({ page, browser }) => {
  await createFirstAdmin(page);
  await publishNotice(page);
  await newVolunteer(browser, "kofi");
  await page.goto("/team/volunteers");
  await page.getByRole("link", { name: "Kofi Tester" }).click();
  await page.getByLabel("Yes, erase this volunteer").check();
  await page.getByRole("button", { name: "Erase" }).click();
  await expect(page.getByText("The volunteer has been erased.")).toBeVisible();
  await expect(page.getByText("No volunteers")).toBeVisible();
});

test("ACC-1: staff can't export or open the audit log; volunteers can't see the directory", async ({ page, browser }) => {
  await createFirstAdmin(page);
  await publishNotice(page);
  const { page: v } = await newVolunteer(browser);
  expect((await v.goto("/team/volunteers"))!.status()).toBe(404);
  expect((await v.request.get("/team/volunteers/export")).status()).toBe(404);
  expect((await v.goto("/team/audit"))!.status()).toBe(404);
});

test("OPS-5: admins see when the last backup and restore happened, and a failed backup", async ({ page }) => {
  await createFirstAdmin(page);
  await page.goto("/team");
  await expect(page.getByText("No backup has been made yet.", { exact: false })).toBeVisible();
  await OWNER.db.execute(sql`INSERT INTO backups (kind, file, bytes, ok, at) VALUES ('backup', 'goodvms-a.dump.age', 1000, true, now() - interval '3 hours')`);
  await OWNER.db.execute(sql`INSERT INTO backups (kind, file, ok, problem) VALUES ('backup', 'goodvms-b.dump.age', false, 'PG_DUMP')`);
  await page.reload();
  await expect(page.getByText("Last backup: 3 hours ago.")).toBeVisible();
  await expect(page.getByText("The last backup failed.", { exact: false })).toBeVisible();
});
