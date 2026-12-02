import AxeBuilder from "@axe-core/playwright";
import { expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { sql } from "drizzle-orm";
import { parseKeyFile } from "../../src/crypto/keys";
import { feedbackToken } from "../../src/data/followup";
import { createEvent, createFirstAdmin, newVisitor, newVolunteer, OWNER, publishNotice, resetData, test } from "./support";

test.beforeEach(resetData);

const TAGS = ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"];

test("ENG-3: the thank-you email's link asks how it was; staff see the rating and comment, without the name", async ({ page, browser }) => {
  test.setTimeout(120_000);
  await createFirstAdmin(page);
  await publishNotice(page);
  const teamUrl = await createEvent(page, { title: "Beach clean-up" });
  const { page: v } = await newVolunteer(browser, "kofi");
  await v.goto("/events");
  await v.getByRole("link", { name: "Beach clean-up" }).click();
  await v.getByRole("button", { name: "Sign up" }).click();
  await expect(v.getByText("You're signed up as Packer.")).toBeVisible();
  // It happened yesterday, and Kofi came.
  await OWNER.db.execute(sql`UPDATE events SET starts_at = now() - interval '27 hours', ends_at = now() - interval '24 hours' WHERE title = 'Beach clean-up'`);
  await page.goto(`${teamUrl}/roster`);
  await page.getByLabel("Attendance").selectOption("attended");
  await page.getByRole("button", { name: "Mark" }).click();
  await expect(page.getByText("Attended · 3 h")).toBeVisible();

  // The link in the thank-you email (ENG-1, ENG-3), made as the worker makes it, with this run's keys.
  const keys = parseKeyFile(readFileSync(path.resolve(__dirname, "../../test-results/e2e-keys.json"), "utf8"));
  const { rows } = await OWNER.db.execute<{ id: string }>(sql`UPDATE event_signups SET thanked_at = now() WHERE status = 'attended' RETURNING id`);
  const anyone = await (await newVisitor(browser)).newPage();
  await anyone.goto(`/feedback/${feedbackToken(keys, { kind: "e", id: rows[0]!.id })}`);
  await expect(anyone.getByRole("heading", { name: "How was it?" })).toBeVisible();
  expect((await new AxeBuilder({ page: anyone }).withTags(TAGS).analyze()).violations.map((x) => x.id)).toEqual([]);
  // One tap rates it; a comment can follow.
  await anyone.getByRole("button", { name: "Great", exact: true }).click();
  await expect(anyone.getByText("Thank you. We've passed it on.")).toBeVisible();
  await anyone.getByLabel("Anything to tell us? (optional)").fill("Bring more gloves next time");
  await anyone.getByRole("button", { name: "Send comment" }).click();
  await expect(anyone.getByText("Thank you for your comment. We've passed it on.")).toBeVisible();

  await page.goto(teamUrl);
  const how = page.getByRole("region", { name: "How it went" });
  await expect(how.getByText("Great: 1")).toBeVisible();
  await expect(how.getByText("“Bring more gloves next time”")).toBeVisible();
  await expect(how.getByText("Kofi")).toHaveCount(0);
});

test("ENG-5, ENG-6: staff see who to follow up and mark them, with a note", async ({ page, browser }) => {
  await createFirstAdmin(page);
  await publishNotice(page);
  await page.goto("/team/follow-up");
  await expect(page.getByText("Nobody to follow up.", { exact: false })).toBeVisible();
  // The nightly job found that Lena stopped coming (ENG-4).
  await newVolunteer(browser, "lena");
  await OWNER.db.execute(sql`INSERT INTO follow_ups (person_id, kind, last_attended_at) SELECT id, 'events', now() - interval '70 days' FROM people WHERE kind = 'volunteer'`);
  await page.getByRole("link", { name: "Follow-up" }).click();
  const open = page.getByRole("region", { name: "To follow up (1)" });
  await expect(open.getByText("Lena Tester")).toBeVisible();
  await expect(open.getByText("Came to 3 or more events in the past 6 months, but none in the past 2.")).toBeVisible();
  expect((await new AxeBuilder({ page }).withTags(TAGS).analyze()).violations.map((x) => x.id)).toEqual([]);
  await open.getByLabel("Note").fill("Rang her: she's moved house, back in a month");
  await open.getByRole("button", { name: "Mark followed up" }).click();
  await expect(page.getByText("Marked followed up.")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("region", { name: "To follow up (0)" })).toBeVisible();
  const done = page.getByRole("region", { name: "Followed up in the past 90 days" });
  await expect(done.getByText("Rang her: she's moved house, back in a month")).toBeVisible();
});
