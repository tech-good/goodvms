import { expect } from "@playwright/test";
import { sql } from "drizzle-orm";
import { OWNER, createEvent, createFirstAdmin, emailTo, newVolunteer, publishNotice, resetData, test } from "./support";

test.beforeEach(resetData);

const MAILPIT = "http://127.0.0.1:58025/api/v1";
async function count(address: string, subject: RegExp) {
  const res = await fetch(`${MAILPIT}/search?query=${encodeURIComponent(`to:${address}`)}`);
  const { messages } = (await res.json()) as { messages: { Subject: string }[] };
  return messages.filter((m) => subject.test(m.Subject)).length;
}

test("EML-4: staff message the volunteers of an event, each getting their own copy", async ({ page, browser }) => {
  await createFirstAdmin(page);
  await publishNotice(page);
  const teamUrl = await createEvent(page);
  const { page: v, email } = await newVolunteer(browser);
  await v.goto("/events");
  await v.getByRole("link", { name: "Saturday food distribution" }).click();
  await v.getByRole("button", { name: "Sign up" }).click();
  await expect(v.getByText("You're signed up as Packer.")).toBeVisible();

  await page.goto(teamUrl);
  await page.getByRole("link", { name: "Message volunteers" }).click();
  await page.getByLabel("Subject").fill("Parking");
  await page.getByLabel("Message").fill("Please park behind the hall, not on Quay Road.");
  // How many it reaches, before it's sent.
  await page.getByRole("button", { name: "Send to 1 volunteer" }).click();
  await expect(page.getByText("Sent to 1 volunteer.")).toBeVisible();
  const text = await emailTo(email, /^Parking$/);
  expect(text).toContain("about Saturday food distribution");
  expect(text).toContain("Please park behind the hall");
});

test("EML-5: announcements reach volunteers until they unsubscribe from the link, and come back when they opt in", async ({ page, browser }) => {
  await createFirstAdmin(page);
  await publishNotice(page);
  const { page: v, email } = await newVolunteer(browser);

  const send = async (subject: string) => {
    await page.goto("/team/announcements");
    await expect(page.getByText(/^(This goes to \d+ volunteers?|No volunteer gets announcements)/)).toBeVisible();
    await page.getByLabel("Subject").fill(subject);
    await page.getByLabel("Message").fill("Join us at the harbour hall on Friday at 7pm.");
    await page.getByLabel(/^Yes, email/).check();
    await page.getByRole("button", { name: "Send" }).click();
  };
  await send("Volunteers' party");
  await expect(page.getByText("Sent to 1 volunteer.")).toBeVisible();
  const text = await emailTo(email, /Volunteers' party/);
  const link = text.match(/https?:\/\/\S+\/unsubscribe\/\S+/)![0];

  await v.goto(link);
  await v.getByRole("button", { name: "Stop announcements" }).click();
  await expect(v.getByText("You won't get announcements any more.", { exact: false })).toBeVisible();
  await send("Second announcement");
  await expect(page.getByText("Nobody to send to.")).toBeVisible();

  await v.goto("/me");
  await v.getByLabel("Announcements").selectOption("yes");
  await v.getByRole("region", { name: "Email" }).getByRole("button", { name: "Save" }).click();
  await expect(v.getByRole("region", { name: "Email" }).getByText("Saved.")).toBeVisible();
  await send("Third announcement");
  await expect(page.getByText("Sent to 1 volunteer.")).toBeVisible();
  await emailTo(email, /Third announcement/);
  expect(await count(email, /Second announcement/)).toBe(0);
});

test("EML-5: email apps' one-click unsubscribe works without signing in", async ({ page, browser, request }) => {
  await createFirstAdmin(page);
  await publishNotice(page);
  const { email } = await newVolunteer(browser);
  await page.goto("/team/announcements");
  await page.getByLabel("Subject").fill("News");
  await page.getByLabel("Message").fill("Hello all.");
  await page.getByLabel(/^Yes, email/).check();
  await page.getByRole("button", { name: "Send" }).click();
  const link = (await emailTo(email, /^News$/)).match(/https?:\/\/\S+\/unsubscribe\/(\S+)/)!;
  expect((await request.post(`/api/unsubscribe/${link[1]}`, { form: { "List-Unsubscribe": "One-Click" } })).status()).toBe(200);
  expect((await request.post(`/api/unsubscribe/${link[1]!.slice(0, -3)}abc`)).status()).toBe(404);
  const [row] = (await OWNER.db.execute<{ out: boolean }>(sql`SELECT announcements_opt_out AS out FROM people WHERE kind = 'volunteer'`)).rows;
  expect(row!.out).toBe(true);
});

test("AUD-3: while email isn't delivered, every team member sees a warning; volunteers don't", async ({ page, browser }) => {
  await createFirstAdmin(page);
  await publishNotice(page);
  const { page: v } = await newVolunteer(browser);
  await OWNER.db.execute(sql`UPDATE email_health SET ok = false, problem = 'ECONNECTION'`);
  await page.goto("/team/events");
  await expect(page.getByRole("alert").filter({ hasText: "Email isn't being delivered" })).toContainText("deploy/.env");
  await v.goto("/me");
  await expect(v.getByText("Email isn't being delivered")).toHaveCount(0);
  await OWNER.db.execute(sql`UPDATE email_health SET ok = true, problem = NULL`);
  await page.reload();
  await expect(page.getByText("Email isn't being delivered")).toHaveCount(0);
});
