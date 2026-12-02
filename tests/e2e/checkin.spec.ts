import AxeBuilder from "@axe-core/playwright";
import { expect } from "@playwright/test";
import { sql } from "drizzle-orm";
import { createEvent, createFirstAdmin, emailTo, linkIn, newVolunteer, OWNER, publishNotice, resetData, test } from "./support";

test.beforeEach(resetData);

test("CHK-1 to CHK-6: staff open check-in; volunteers scan or type the code; signed-out ones sign in first; others are refused; staff stop it", async ({ page, browser }) => {
  test.setTimeout(150_000);
  await createFirstAdmin(page);
  await publishNotice(page);
  const teamUrl = await createEvent(page, { title: "Beach clean-up" });
  const signUp = async (name: string) => {
    const volunteer = await newVolunteer(browser, name);
    await volunteer.page.goto("/events");
    await volunteer.page.getByRole("link", { name: "Beach clean-up" }).click();
    await volunteer.page.getByRole("button", { name: "Sign up" }).click();
    await expect(volunteer.page.getByText("You're signed up as Packer.")).toBeVisible();
    return volunteer;
  };
  const kofi = await signUp("kofi");
  const tom = await signUp("tom");
  const lena = await newVolunteer(browser, "lena");
  // The event starts now.
  await OWNER.db.execute(sql`UPDATE events SET starts_at = now() - interval '5 minutes', ends_at = now() + interval '3 hours' WHERE title = 'Beach clean-up'`);

  // CHK-1, CHK-2: optional; starting it shows the display on this device.
  await page.goto(`${teamUrl}/roster`);
  await page.getByRole("region", { name: "QR check-in" }).getByRole("button", { name: "Start QR check-in" }).click();
  await page.waitForURL(/\/check-in\/display\/[0-9a-f-]{36}$/);
  const displayUrl = page.url();
  await expect(page.getByRole("heading", { name: "Beach clean-up" })).toBeVisible();
  const qr = page.getByRole("img", { name: "QR code for checking in" });
  await expect(qr).toBeVisible();
  // No personal data, and not the display's own address.
  await expect(page.getByText(/Kofi|Tom|@example/)).toHaveCount(0);
  await expect(page.getByText(displayUrl)).toHaveCount(0);
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
  expect(violations.map((v) => v.id)).toEqual([]);

  // CHK-4: Kofi scans and is checked in at once.
  await kofi.page.goto((await qr.getAttribute("data-url"))!);
  await expect(kofi.page.getByRole("heading", { name: "You're checked in" })).toBeVisible();
  await expect(kofi.page.getByText("Thank you for coming.")).toBeVisible();

  // CHK-5: Lena isn't signed up: she types the code, and is asked to see staff.
  const short = (await page.locator("[data-short-code]").getAttribute("data-short-code"))!;
  await lena.page.goto("/check-in");
  await lena.page.getByLabel("Code").fill(short);
  await lena.page.getByRole("button", { name: "Check in" }).click();
  await expect(lena.page.getByRole("heading", { name: "Please see a staff member" })).toBeVisible();

  // CHK-4: Tom has signed out. He scans, signs in by email, and is checked in.
  await tom.page.context().clearCookies();
  await page.reload();
  await tom.page.goto((await page.getByRole("img", { name: "QR code for checking in" }).getAttribute("data-url"))!);
  await expect(tom.page.getByRole("heading", { name: "Sign in to check in" })).toBeVisible();
  await tom.page.getByLabel("Email address").fill(tom.email);
  await tom.page.getByRole("button", { name: "Email me a link" }).click();
  await tom.page.goto(linkIn(await emailTo(tom.email, /Your sign-in link/)));
  await tom.page.getByRole("button", { name: "Continue" }).click();
  await expect(tom.page.getByRole("heading", { name: "You're checked in" })).toBeVisible();

  // The roster shows them attended; staff can still mark anyone by hand.
  await page.goto(`${teamUrl}/roster`);
  await expect(page.getByText("Attended · 3.1 h")).toHaveCount(2);

  // CHK-2, CHK-6: staff stop it; the display goes blank and its codes stop working.
  const panel = page.getByRole("region", { name: "QR check-in" });
  await panel.getByLabel(/Stop check-in now/).check();
  await panel.getByRole("button", { name: "Stop check-in" }).click();
  await expect(page.getByText("Check-in stopped.")).toBeVisible();
  await page.goto(displayUrl);
  await expect(page.getByText("Check-in has been stopped.")).toBeVisible();
  await lena.page.goto("/check-in");
  await lena.page.getByLabel("Code").fill(short);
  await lena.page.getByRole("button", { name: "Check in" }).click();
  await expect(lena.page.getByText("That isn't the code on the screen now.", { exact: false })).toBeVisible();
});

test("CHK-4: a sign-in page reached without scanning carries no check-in", async ({ page }) => {
  await createFirstAdmin(page);
  await page.context().clearCookies();
  await page.goto(`/sign-in?checkin=${crypto.randomUUID()}`);
  await expect(page.getByRole("heading", { name: "Sign in", exact: true })).toBeVisible();
});
