import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, test } from "vitest";
import { emailOutbox } from "@/data/schema";
import { signUpVolunteer } from "@/data/volunteers";
import { createTransport } from "@/email/transport";
import { sendDueEmails } from "@/worker/email";
import { clearMailpit, MAILPIT_SMTP_PORT, mailpitMessages, mailpitText, reset, testKeys } from "./env";
import { ORIGIN, age, app, publishTestNotice } from "./helpers";

const keys = testKeys();
const mailpit = createTransport({ host: "127.0.0.1", port: MAILPIT_SMTP_PORT, tls: "off", from: "volunteer@example.org" });
const broken = createTransport({ host: "127.0.0.1", port: 1, tls: "off", from: "volunteer@example.org" });

beforeEach(async () => {
  await reset();
  await clearMailpit();
  await publishTestNotice(keys);
  await signUpVolunteer({ db: app.db, keys, origin: ORIGIN }, { email: "amina@example.org", profile: { fullName: "Amina Yusuf" }, noticeVersion: 1, olderThanConsentAge: true });
});
afterAll(() => app.pool.end());

describe("EML: the outbox and the worker", () => {
  test("VOL-3: the worker sends the confirmation through the mail server, then forgets its link", async () => {
    expect(await sendDueEmails(app.db, keys, mailpit, "volunteer@example.org")).toBe(1);
    const [message] = await mailpitMessages();
    expect(message).toMatchObject({ Subject: "Confirm your email address", To: [{ Address: "amina@example.org" }] });
    const text = await mailpitText(message!.ID);
    expect(text).toContain("Hello Amina Yusuf,");
    expect(text).toContain("Harbour Food Bank");
    expect(text).toMatch(new RegExp(`${ORIGIN}/link/[A-Za-z0-9_-]{43}`));

    const [row] = await app.db.select().from(emailOutbox);
    expect(row).toMatchObject({ status: "sent", payload: "" });
    expect(await sendDueEmails(app.db, keys, mailpit, "volunteer@example.org")).toBe(0);
  });

  test("EML: a failed send is retried later, and given up after five attempts, without personal data in the error", async () => {
    expect(await sendDueEmails(app.db, keys, broken, "volunteer@example.org")).toBe(0);
    let [row] = await app.db.select().from(emailOutbox);
    expect(row).toMatchObject({ status: "pending", attempts: 1 });
    expect(row!.lastError).not.toContain("amina");
    expect(row!.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());

    for (let i = 0; i < 4; i++) {
      await age("email_outbox", "next_attempt_at", "2 hours");
      await sendDueEmails(app.db, keys, broken, "volunteer@example.org");
    }
    [row] = await app.db.select().from(emailOutbox).where(eq(emailOutbox.id, row!.id));
    expect(row).toMatchObject({ status: "failed", attempts: 5, payload: "" });
  });

  test("EML: an email being sent isn't picked up twice", async () => {
    const [a, b] = await Promise.all([
      sendDueEmails(app.db, keys, mailpit, "volunteer@example.org"),
      sendDueEmails(app.db, keys, mailpit, "volunteer@example.org"),
    ]);
    expect(a + b).toBe(1);
    expect(await mailpitMessages()).toHaveLength(1);
  });
});
