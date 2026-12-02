import { expect } from "@playwright/test";
import { createFirstAdmin, emailTo, linkIn, newVisitor, publishNotice, resetData, test, uniqueEmail } from "./support";

test.beforeEach(async ({ browser }) => {
  await resetData();
  const admin = await (await newVisitor(browser)).newPage();
  await createFirstAdmin(admin);
  await publishNotice(admin);
  await admin.context().close();
});

test("VOL-1, VOL-2, VOL-3, VOL-6, VOL-7: a volunteer signs up, confirms, edits their profile and signs in again @browsers", async ({ page }) => {
  const amina = uniqueEmail("amina");
  await page.goto("/");
  await page.getByRole("link", { name: "Sign up to volunteer" }).click();
  await page.getByLabel("Email address").fill(amina);
  await page.getByLabel("Full name").fill("Amina Yusuf");
  await page.getByLabel(/Phone/).fill("8123 4567");
  await page.getByRole("button", { name: "Sign up" }).click();
  await expect(page.getByText("Enter the number with its country code", { exact: false })).toBeVisible();
  await expect(page.getByText("Agree to the privacy notice to sign up.")).toBeVisible();
  // What was typed is kept.
  await expect(page.getByLabel("Full name")).toHaveValue("Amina Yusuf");

  await page.getByLabel(/Phone/).fill("+65 8123 4567");
  await page.getByLabel("I am 16 or older.").check();
  await page.getByLabel("I have read the privacy notice and agree to it.").check();
  await page.getByRole("button", { name: "Sign up" }).click();
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();

  const confirm = linkIn(await emailTo(amina, /Confirm your email/));
  await page.goto(confirm);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: "Your profile" }).first()).toBeVisible();
  await expect(page.getByLabel(/Phone/)).toHaveValue("+6581234567");

  await page.getByLabel(/Preferred name/).fill("Mina");
  await page.getByRole("region", { name: "Your details" }).getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Your profile is saved.")).toBeVisible();

  // The same link can't be used again.
  await page.goto(confirm);
  await expect(page.getByText("This link has expired or has already been used.")).toBeVisible();

  await page.goto("/me");
  await page.getByRole("button", { name: "Sign out", exact: true }).first().click();
  await page.goto("/sign-in");
  await page.getByLabel("Email address").fill(amina);
  await page.getByRole("button", { name: "Email me a link" }).click();
  await page.goto(linkIn(await emailTo(amina, /sign-in link/)));
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByLabel(/Preferred name/)).toHaveValue("Mina");
});

test("VOL-9: someone under the guardian-consent age can't sign up themselves, and is asked to contact the organisation", async ({ page }) => {
  await page.goto("/sign-up");
  await page.getByLabel("Email address").fill(uniqueEmail("young"));
  await page.getByLabel("Full name").fill("Sam Young");
  await page.getByLabel("I have read the privacy notice and agree to it.").check();
  await page.getByRole("button", { name: "Sign up" }).click();
  await expect(page.locator("form [role=alert]")).toContainText("You need to be 16 or older");
  await expect(page.locator("form [role=alert]")).toContainText("Please ask the organisation");
});

test("VOL-8: a volunteer can't open team pages", async ({ page }) => {
  const amina = uniqueEmail("amina");
  await page.goto("/sign-up");
  await page.getByLabel("Email address").fill(amina);
  await page.getByLabel("Full name").fill("Amina Yusuf");
  await page.getByLabel("I am 16 or older.").check();
  await page.getByLabel("I have read the privacy notice and agree to it.").check();
  await page.getByRole("button", { name: "Sign up" }).click();
  await page.goto(linkIn(await emailTo(amina, /Confirm/)));
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL("/me");
  expect((await page.goto("/team"))!.status()).toBe(404);
});
