import { expect } from "@playwright/test";
import { createFirstAdmin, createProgramme, emailTo, linkIn, newVisitor, newVolunteer, publishNotice, resetData, test, uniqueEmail } from "./support";

test.beforeEach(resetData);

test("PRG-1, PRG-2, PRG-3: staff create a weekly programme, skip one session, change another, and reschedule", async ({ page }) => {
  await createFirstAdmin(page);
  await createProgramme(page, { count: 12 });
  await expect(page.getByRole("heading", { level: 1, name: "Seniors befriender programme" })).toBeVisible();
  await expect(page.getByText(/^Every week on .*09:00–11:00, from .*, 12 sessions \(Asia\/Singapore\) · Bukit Timah Senior Home$/)).toBeVisible();

  const sessions = page.getByRole("region", { name: "Sessions" }).getByRole("listitem");
  await expect(sessions.first()).toContainText("09:00–11:00");
  const count = await sessions.count();
  expect(count).toBeGreaterThanOrEqual(12);

  // PRG-3: skip the first session; the others stay.
  await sessions.nth(0).getByRole("button", { name: "Skip this session" }).click();
  await expect(sessions.nth(0).getByText("Session saved.")).toBeVisible();
  await expect(sessions.nth(0).getByText("Skipped")).toBeVisible();
  await expect(sessions.nth(0).getByRole("button", { name: "Put this session back" })).toBeVisible();

  // PRG-3: change the second session's times and place.
  const second = sessions.nth(1);
  await second.getByText("Change this session").click();
  await second.getByLabel("Starts").fill("14:00");
  await second.getByLabel("Ends").fill("16:00");
  await second.getByLabel("Location").fill("Community Hall");
  await second.getByRole("button", { name: "Save this session" }).click();
  await expect(second.getByText("Session saved.")).toBeVisible();
  await page.reload();
  await expect(sessions.nth(1)).toContainText("14:00–16:00 · Community Hall");
  await expect(sessions.nth(1).getByText("Changed", { exact: true })).toBeVisible();

  // PRG-3: a new time for the programme; the session changed on its own keeps its own.
  const details = page.getByRole("region", { name: "Details and schedule" });
  await details.getByLabel("Starts").fill("10:00");
  await details.getByLabel("Ends", { exact: true }).fill("12:00");
  await details.getByRole("button", { name: "Save changes" }).click();
  await expect(details.getByText("Saved.")).toBeVisible();
  await page.reload();
  await expect(sessions.nth(1)).toContainText("14:00–16:00");
  await expect(sessions.nth(2)).toContainText("10:00–12:00");

  await page.goto("/team/programmes");
  await expect(page.getByRole("link", { name: "Seniors befriender programme" })).toBeVisible();
});

test("PRG-1, PRG-5: a programme's form explains its mistakes, and cancelling moves it to the ended list", async ({ page }) => {
  await createFirstAdmin(page);
  await page.goto("/team/programmes/new");
  await page.getByLabel("Title").fill("Monthly beach clean-up");
  await page.getByLabel("Repeats").selectOption("weekly");
  await page.getByRole("button", { name: "Create programme" }).click();
  await expect(page.getByText("Choose at least one day.")).toBeVisible();
  await expect(page.getByText("Say where it is.")).toBeVisible();

  const url = await createProgramme(page, { title: "Monthly beach clean-up" });
  await page.goto(url);
  const cancel = page.getByRole("region", { name: "Cancel this programme" });
  await cancel.getByLabel("Yes, cancel this programme").check();
  await cancel.getByRole("button", { name: "Cancel programme" }).click();
  await expect(page.getByText("This programme was cancelled.")).toBeVisible();
  await page.goto("/team/programmes?when=past");
  await expect(page.getByRole("link", { name: "Monthly beach clean-up" })).toBeVisible();
});

test("SGN-7, PRG-7, HRS-1, HRS-2: staff add a member for some days, then mark their attendance at a session", async ({ page, browser }) => {
  await createFirstAdmin(page);
  await publishNotice(page);
  const { email } = await newVolunteer(browser);
  // Every day of the week, from three days ago, starting at midnight: some sessions have started,
  // and at least one of them is on a weekday, whichever day the test runs (from yesterday, a
  // Sunday's run had only Saturday's).
  const url = await createProgramme(page, { days: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"], daysAhead: -3, startTime: "00:00", endTime: "01:30", count: 20 });

  await page.getByRole("link", { name: "Members (0)" }).click();
  const add = page.getByRole("region", { name: "Add a member" });
  await add.getByLabel("Email address").fill("nobody@example.org");
  await add.getByRole("button", { name: "Add member" }).click();
  await expect(add.getByText("No active volunteer account uses that address.")).toBeVisible();
  await add.getByLabel("Email address").fill(email);
  await add.getByRole("button", { name: "Add member" }).click();
  await expect(add.getByText("Added. They've been emailed.")).toBeVisible();
  await emailTo(email, /You've joined Seniors befriender programme/);

  // PRG-7: weekdays only.
  const members = page.getByRole("region", { name: "Members" });
  await page.reload();
  await expect(members.getByText("Amina Tester")).toBeVisible();
  for (const day of ["Saturday", "Sunday"]) await members.getByLabel(day).uncheck();
  await members.getByRole("button", { name: "Save days" }).click();
  await expect(members.getByText("Days saved.")).toBeVisible();
  await page.reload();
  await expect(members.getByText("Comes on Monday, Tuesday, Wednesday, Thursday, Friday")).toBeVisible();

  // HRS-1, HRS-2: the latest earlier session on a weekday, or today's if it's a weekday.
  await page.goto(`${url}?when=earlier`);
  const earlier = page.getByRole("region", { name: "Sessions" }).getByRole("listitem");
  await expect(earlier.first()).toBeVisible();
  const weekday = earlier.filter({ hasNotText: /^(Sat|Sun)\b/ }).first();
  await weekday.getByRole("link", { name: /^(Who's coming|Attendance)$/ }).click();
  const sheet = page.getByRole("region", { name: "Who's coming" });
  await expect(sheet.getByText("Amina Tester")).toBeVisible();
  await sheet.getByLabel("Attendance").selectOption("attended");
  await sheet.getByRole("button", { name: "Mark" }).click();
  await expect(sheet.getByText("Marked.")).toBeVisible();
  await page.reload();
  await expect(sheet.getByText("Attended · 1.5 h")).toBeVisible();
  await sheet.getByText("Adjust hours").click();
  await sheet.getByLabel("Minutes").fill("60");
  await sheet.getByLabel("Reason").fill("Left at half past");
  await sheet.getByRole("button", { name: "Save hours" }).click();
  await expect(sheet.getByText("Hours saved.")).toBeVisible();
  await page.reload();
  await expect(sheet.getByText("Attended · 1 h · Left at half past")).toBeVisible();
});

test("PRG-4, PUB-3, PUB-4, SGN-6, PRG-7: a visitor finds a programme, joins after creating an account, chooses days and leaves", async ({ page, browser }) => {
  await createFirstAdmin(page);
  await publishNotice(page);
  await createProgramme(page, { count: 12 });

  const visitor = await (await newVisitor(browser)).newPage();
  await visitor.goto("/");
  await expect(visitor.getByRole("heading", { name: "Regular volunteering" })).toBeVisible();
  // PUB-20: the menu lists the next programmes.
  const menu = visitor.getByRole("navigation", { name: "Main menu" });
  await menu.getByText("Programmes", { exact: true }).click();
  await menu.getByRole("link", { name: "See all programmes" }).click();
  await expect(visitor.getByRole("heading", { level: 1, name: "Programmes" })).toBeVisible();
  await visitor.getByRole("main").getByRole("link", { name: "Seniors befriender programme" }).click();
  await expect(visitor).toHaveURL(/\/programmes\/[0-9a-f-]{36}\/seniors-befriender-programme$/);
  await expect(visitor.getByText(/^Every week on Tuesday and Thursday, 09:00–11:00/)).toBeVisible();
  await expect(visitor.getByRole("heading", { name: "Next sessions" })).toBeVisible();

  // PUB-4: joining as a visitor goes through creating an account, then completes.
  await visitor.getByRole("button", { name: "Join this programme" }).click();
  await expect(visitor.getByRole("heading", { name: "Sign in to join" })).toBeVisible();
  await expect(visitor.getByText("You're joining Seniors befriender programme.", { exact: false })).toBeVisible();
  await visitor.getByRole("link", { name: "Sign up to volunteer" }).click();
  await expect(visitor.getByRole("heading", { name: "Sign up to volunteer" })).toBeVisible();
  await expect(visitor.getByText("You're joining Seniors befriender programme.", { exact: false })).toBeVisible();
  const email = uniqueEmail("amina");
  await visitor.getByLabel("Email address").fill(email);
  await visitor.getByLabel("Full name").fill("Amina Tester");
  await visitor.getByLabel("I am 16 or older.").check();
  await visitor.getByLabel("I have read the privacy notice and agree to it.").check();
  await visitor.getByRole("button", { name: "Sign up" }).click();
  await expect(visitor.getByRole("heading", { name: "Check your email" })).toBeVisible();
  await visitor.goto(linkIn(await emailTo(email, /Confirm your email/)));
  await visitor.getByRole("button", { name: "Continue" }).click();
  await expect(visitor).toHaveURL(/\/programmes\/.+\?join=joined$/);
  await expect(visitor.getByText("You've joined. We've emailed you the details.")).toBeVisible();
  await emailTo(email, /You've joined Seniors befriender programme/);

  // PRG-7: Thursdays only.
  const membership = visitor.getByRole("region", { name: "You're a member of this programme." });
  await membership.getByLabel("Tuesday").uncheck();
  await membership.getByRole("button", { name: "Save my days" }).click();
  await expect(membership.getByText("Saved. Your reminders follow your days.")).toBeVisible();
  await visitor.reload();
  await expect(membership.getByText("You come on Thursday.")).toBeVisible();

  await visitor.goto("/me");
  const mine = visitor.getByRole("region", { name: "Your programmes" });
  await expect(mine.getByRole("link", { name: "Seniors befriender programme" })).toBeVisible();
  await expect(mine.getByText(/^Next: Thursday,/)).toBeVisible();

  await mine.getByRole("link", { name: "Seniors befriender programme" }).click();
  await visitor.getByRole("button", { name: "Leave this programme" }).click();
  await expect(visitor.getByText("You've left the programme. We've emailed you to confirm.")).toBeVisible();
  await expect(visitor.getByRole("button", { name: "Join this programme" })).toBeVisible();
});
