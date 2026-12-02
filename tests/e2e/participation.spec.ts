import { expect } from "@playwright/test";
import { createEvent, createFirstAdmin, emailTo, newVolunteer, publishNotice, resetData, test } from "./support";

test.beforeEach(resetData);

test("VOL-7, SGN-2, SGN-3: a volunteer sees their sign-up and cancels it, freeing the place", async ({ page, browser }) => {
  await createFirstAdmin(page);
  await publishNotice(page);
  await createEvent(page, { capacity: 1 });
  const { page: v, email } = await newVolunteer(browser);
  await v.goto("/events");
  await v.getByRole("link", { name: "Saturday food distribution" }).click();
  await v.getByRole("button", { name: "Sign up" }).click();
  await expect(v.getByText("You're signed up as Packer.")).toBeVisible();

  await v.goto("/me");
  const signups = v.getByRole("region", { name: "Your sign-ups" });
  await expect(signups.getByRole("link", { name: "Saturday food distribution" })).toBeVisible();
  await expect(signups.getByText("You can cancel up to 24 hours before the start.")).toBeVisible();
  await signups.getByRole("button", { name: "Cancel my place" }).click();
  await expect(signups.getByText("Your place is cancelled.", { exact: false })).toBeVisible();
  await emailTo(email, /Cancelled: your place/);

  await v.goto("/events");
  await v.getByRole("link", { name: "Saturday food distribution" }).click();
  await expect(v.getByText("1 of 1 places left")).toBeVisible();
});

test("SGN-5, HRS-1, HRS-2, HRS-3, HRS-4: staff add a volunteer, mark attendance and adjust hours; the volunteer and reports see them @browsers", async ({ page, browser }) => {
  await createFirstAdmin(page);
  await publishNotice(page);
  const teamUrl = await createEvent(page, { title: "Beach clean-up", daysAhead: -2 });
  const { page: v, email } = await newVolunteer(browser, "kofi");

  await page.goto(`${teamUrl}/roster`);
  const add = page.getByRole("region", { name: "Add someone who came" });
  await add.getByLabel("Email address").fill("nobody@example.org");
  await add.getByRole("button", { name: "Add to role" }).click();
  await expect(add.getByText("No active volunteer account uses that address.")).toBeVisible();
  await add.getByLabel("Email address").fill(email);
  await add.getByRole("button", { name: "Add to role" }).click();
  await expect(page.getByText("Kofi Tester")).toBeVisible();
  await expect(page.getByText(email)).toBeVisible();

  await page.getByLabel("Attendance").selectOption("attended");
  await page.getByRole("button", { name: "Mark" }).click();
  await expect(page.getByText("Attended · 3 h")).toBeVisible();
  await expect(page.getByLabel("Attendance")).toHaveValue("attended");

  await page.getByText("Adjust hours").click();
  await page.getByLabel("Minutes").fill("150");
  await page.getByLabel("Reason").fill("Left early, with thanks");
  await page.getByRole("button", { name: "Save hours" }).click();
  await expect(page.getByText("Attended · 2.5 h · Left early, with thanks")).toBeVisible();

  await v.goto("/me");
  const hours = v.getByRole("region", { name: "Your hours" });
  await expect(hours.getByText("2.5 hours in total")).toBeVisible();
  await expect(hours.getByText("Attended · 2.5 h")).toBeVisible();

  await page.goto("/team/reports");
  const byEvent = page.getByRole("region", { name: "By event" });
  await expect(byEvent.getByRole("row", { name: /Beach clean-up/ })).toContainText("2.5");
  await expect(page.getByRole("region", { name: "By month" })).not.toContainText("Kofi");
});

test("HRS-1: attendance can't be marked before an event starts", async ({ page, browser }) => {
  await createFirstAdmin(page);
  await publishNotice(page);
  const teamUrl = await createEvent(page);
  const { email } = await newVolunteer(browser);
  await page.goto(`${teamUrl}/roster`);
  await page.getByRole("region", { name: "Add a volunteer" }).getByLabel("Email address").fill(email);
  await page.getByRole("button", { name: "Add to role" }).click();
  await expect(page.getByText("Amina Tester")).toBeVisible();
  await expect(page.getByText("Mark attendance once the event has started.", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: "Mark" })).toHaveCount(0);
});
