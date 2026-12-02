import { expect } from "@playwright/test";
import { sql } from "drizzle-orm";
import { createEvent, createFirstAdmin, emailTo, newVisitor, newVolunteer, OWNER, publishNotice, resetData, test } from "./support";

test.beforeEach(resetData);

test("CRT-10, CRT-1, CRT-3, CRT-6, CRT-7, CRT-8: an admin chooses a design; staff create and send a certificate; the volunteer downloads it; it verifies until revoked", async ({ page, browser }) => {
  test.setTimeout(120_000);
  await createFirstAdmin(page);
  await publishNotice(page);

  // CRT-10, CRT-4, CRT-7: the design, signatory and verification page.
  await page.goto("/team/settings");
  const settings = page.getByRole("region", { name: "Certificates" });
  await settings.getByLabel("Design").selectOption("modern");
  await settings.getByLabel("Signatory's name").fill("Rosa Mendes");
  await settings.getByLabel("Signatory's title").fill("Volunteer Manager");
  await settings.getByLabel("Verification page").selectOption("on");
  await settings.getByRole("button", { name: "Save certificate settings" }).click();
  await expect(settings.getByText("Certificate settings saved.")).toBeVisible();
  for (const design of ["classic", "modern", "minimal"]) {
    await expect(settings.getByRole("link", { name: new RegExp(`Preview the ${design} design`, "i") })).toBeVisible();
    const preview = await page.request.get(`/team/settings/certificate-preview?design=${design}`);
    expect(preview.headers()["content-type"]).toBe("application/pdf");
    expect((await preview.body()).subarray(0, 5).toString()).toBe("%PDF-");
  }

  // CRT-1: certificates for the volunteers marked attended.
  const teamUrl = await createEvent(page, { title: "Beach clean-up", daysAhead: -2 });
  const { page: v, email } = await newVolunteer(browser, "kofi");
  await page.goto(`${teamUrl}/roster`);
  const add = page.getByRole("region", { name: "Add someone who came" });
  await add.getByLabel("Email address").fill(email);
  await add.getByRole("button", { name: "Add to role" }).click();
  await page.getByLabel("Attendance").selectOption("attended");
  await page.getByRole("button", { name: "Mark" }).click();
  await expect(page.getByText("Attended · 3 h")).toBeVisible();

  await page.goto(teamUrl);
  await page.getByRole("link", { name: "Certificates" }).click();
  await page.getByRole("button", { name: "Create certificates" }).click();
  await expect(page.getByText("Created 1 certificate.")).toBeVisible();
  const list = page.getByRole("region", { name: "Certificates created" });
  await expect(list.getByRole("cell", { name: "Kofi Tester" })).toBeVisible();
  await expect(list.getByText("Not sent")).toBeVisible();

  // CRT-3: nothing goes until staff send; then each volunteer gets their own.
  await list.getByRole("button", { name: "Send 1 certificate" }).click();
  await expect(page.getByText("Sent 1 certificate.")).toBeVisible();
  await expect(page.getByRole("region", { name: "Certificates created" }).getByText(/^Sent /)).toBeVisible();
  expect(await emailTo(email, /Your certificate from/)).toContain("Your certificate for Beach clean-up is attached as a PDF.");

  // CRT-6: the volunteer downloads it from their profile.
  await v.goto("/me");
  const mine = v.getByRole("region", { name: "Your certificates" });
  await expect(mine.getByText("Beach clean-up")).toBeVisible();
  const [download] = await Promise.all([v.waitForEvent("download"), mine.getByRole("link", { name: "Download (PDF)" }).click()]);
  expect(download.suggestedFilename()).toBe("certificate-beach-clean-up.pdf");

  // CRT-7: anyone with the number can check it, while the page is on.
  const { rows } = await OWNER.db.execute<{ number: string }>(sql`SELECT number FROM certificates`);
  const anyone = await (await newVisitor(browser)).newPage();
  await anyone.goto(`/verify/${rows[0]!.number}`);
  await expect(anyone.getByRole("heading", { name: "Valid certificate" })).toBeVisible();
  await expect(anyone.getByText("Kofi Tester")).toBeVisible();
  await expect(anyone.getByText("3 hours")).toBeVisible();

  // CRT-8: revoked, it's no longer valid, and the volunteer can't download it.
  await page.reload();
  const row = page.getByRole("region", { name: "Certificates created" });
  await row.getByText("Revoke", { exact: true }).click();
  await row.getByLabel(/Revoke Kofi Tester's certificate/).check();
  await row.getByRole("button", { name: "Revoke certificate" }).click();
  await expect(page.getByText("Certificate revoked.")).toBeVisible();
  await expect(page.getByRole("region", { name: "Certificates created" }).getByText("Revoked", { exact: true })).toBeVisible();
  await anyone.reload();
  await expect(anyone.getByRole("heading", { name: "Not a valid certificate" })).toBeVisible();
  await expect(anyone.getByText("Kofi Tester")).toHaveCount(0);
  await v.reload();
  await expect(v.getByRole("region", { name: "Your certificates" }).getByText("Withdrawn by the organisation")).toBeVisible();
});

test("CRT-7: the verification page doesn't exist until an admin turns it on", async ({ page }) => {
  await createFirstAdmin(page);
  const response = await page.goto("/verify/AAAAAAAAAAAAAAAAAAAAAAAAAA");
  expect(response?.status()).toBe(404);
});
