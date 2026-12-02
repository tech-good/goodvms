import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, test } from "vitest";
import type { Caller } from "@/access/roles";
import { addRole, createEvent, getTeamEvent, signUpForRole, updateEvent, type EventInput } from "@/data/events";
import {
  announce,
  getEmailHealth,
  messageEventVolunteers,
  queueReminders,
  recordEmailHealth,
  setOwnEmailPreferences,
  unsubscribe,
  unsubscribeToken,
} from "@/data/messaging";
import { cancelOwnSignup } from "@/data/participation";
import { createPerson } from "@/data/people";
import { eventSignups, people } from "@/data/schema";
import { createTransport } from "@/email/transport";
import { checkEmailHealth, sendDueEmails } from "@/worker/email";
import { clearMailpit, MAILPIT_API, MAILPIT_SMTP_PORT, owner, reset, testKeys } from "./env";
import { ORIGIN, app, queued, system } from "./helpers";

const keys = testKeys();
const staff: Caller = { kind: "person", personId: crypto.randomUUID(), role: "staff", steppedUpAt: new Date() };
const viewer: Caller = { kind: "person", personId: crypto.randomUUID(), role: "viewer", steppedUpAt: new Date() };
const as = (caller: Caller) => ({ caller, db: app.db, keys });
const base: EventInput = { title: "Food drive", description: "Sort donations.", date: new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10), startTime: "09:00", endTime: "12:00", location: "Hall", tags: "", visibility: "public" };

async function volunteer(name: string) {
  const { id } = await createPerson(as(system), { kind: "volunteer", role: "volunteer", email: `${name}@example.org`, fullName: name });
  return { kind: "person", personId: id, role: "volunteer", steppedUpAt: new Date() } as Caller & { personId: string };
}
async function eventIn(hours: number) {
  const id = await createEvent(as(staff), base);
  await owner.db.execute(sql`UPDATE events SET starts_at = now() + make_interval(hours => ${hours}), ends_at = now() + make_interval(hours => ${hours + 3}) WHERE id = ${id}`);
  await addRole(as(staff), id, { name: "Sorter", capacity: 10 });
  return { id, roleId: (await getTeamEvent(as(staff), id))!.roles[0]!.id };
}

beforeEach(reset);
afterAll(() => app.pool.end());

describe("SGN-4: reminders", () => {
  test("SGN-4: a reminder is queued once, within the organisation's window before the event", async () => {
    const soon = await eventIn(20);
    const later = await eventIn(40);
    const amina = await volunteer("amina");
    await signUpForRole(as(amina), soon.roleId, ORIGIN);
    await signUpForRole(as(amina), later.roleId, ORIGIN);
    expect(await queueReminders(app.db, keys, ORIGIN)).toBe(1);
    expect(await queueReminders(app.db, keys, ORIGIN)).toBe(0);
    const reminders = (await queued(keys, amina.personId)).filter((m) => m.template === "event-reminder");
    expect(reminders).toMatchObject([{ payload: { event: "Food drive", role: "Sorter", place: "Hall" } }]);
  });

  test("SGN-4: the organisation can change the timing or turn reminders off; cancelled places get none", async () => {
    const e = await eventIn(40);
    const amina = await volunteer("amina");
    const kofi = await volunteer("kofi");
    await signUpForRole(as(amina), e.roleId, ORIGIN);
    await signUpForRole(as(kofi), e.roleId, ORIGIN);
    const [kofiSignup] = await app.db.select().from(eventSignups).where(eq(eventSignups.personId, kofi.personId));
    await cancelOwnSignup(as(kofi), kofiSignup!.id, ORIGIN);
    await owner.db.execute(sql`UPDATE settings SET reminder_hours = 0`);
    expect(await queueReminders(app.db, keys, ORIGIN)).toBe(0);
    await owner.db.execute(sql`UPDATE settings SET reminder_hours = 48`);
    expect(await queueReminders(app.db, keys, ORIGIN)).toBe(1);
  });

  test("SGN-4: moving an event sends a fresh reminder before its new time", async () => {
    const e = await eventIn(20);
    const amina = await volunteer("amina");
    await signUpForRole(as(amina), e.roleId, ORIGIN);
    await queueReminders(app.db, keys, ORIGIN);
    await updateEvent(as(staff), e.id, { ...base, date: new Date(Date.now() + 86_400_000 / 2).toISOString().slice(0, 10), startTime: "23:00", endTime: "23:30" }, ORIGIN);
    await owner.db.execute(sql`UPDATE events SET starts_at = now() + interval '10 hours', ends_at = now() + interval '11 hours'`);
    expect(await queueReminders(app.db, keys, ORIGIN)).toBe(1);
  });
});

describe("EML-4: staff messages", () => {
  test("EML-4: everyone holding a place gets their own copy, even if they opted out of announcements", async () => {
    const e = await eventIn(40);
    const amina = await volunteer("amina");
    const kofi = await volunteer("kofi");
    await volunteer("lena");
    await signUpForRole(as(amina), e.roleId, ORIGIN);
    await signUpForRole(as(kofi), e.roleId, ORIGIN);
    await setOwnEmailPreferences(as(kofi), { announcements: false, thankYous: true });
    expect(await messageEventVolunteers(as(staff), e.id, { subject: "Parking", body: "Park behind the hall." }, ORIGIN)).toBe(2);
    const messages = (await queued(keys)).filter((m) => m.template === "staff-message");
    expect(messages.map((m) => m.personId).sort()).toEqual([amina.personId, kofi.personId].sort());
    expect(messages[0]!.payload).toMatchObject({ subject: "Parking", body: "Park behind the hall.", event: "Food drive" });
    await expect(messageEventVolunteers(as(viewer), e.id, { subject: "x", body: "y" }, ORIGIN)).rejects.toThrow("permission");
  });
});

describe("EML-5: announcements and opting out", () => {
  test("EML-5: announcements skip volunteers who opted out, and carry an unsubscribe link that works without signing in", async () => {
    const amina = await volunteer("amina");
    const kofi = await volunteer("kofi");
    await setOwnEmailPreferences(as(kofi), { announcements: false, thankYous: true });
    expect(await announce(as(staff), { subject: "Volunteers' party", body: "Join us on Friday." }, ORIGIN)).toBe(1);
    const [mail] = (await queued(keys)).filter((m) => m.template === "announcement");
    expect(mail!.personId).toBe(amina.personId);
    const link = String(mail!.payload.unsubscribe);
    expect(link).toBe(`${ORIGIN}/unsubscribe/${unsubscribeToken(keys, amina.personId)}`);

    expect(await unsubscribe({ db: app.db, keys }, link.split("/").pop()!)).toBe(true);
    const [row] = await app.db.select({ out: people.announcementsOptOut }).from(people).where(eq(people.id, amina.personId));
    expect(row!.out).toBe(true);
    expect(await announce(as(staff), { subject: "Again", body: "Hello." }, ORIGIN)).toBe(0);
  });

  test("EML-5: a forged or altered unsubscribe link does nothing", async () => {
    const amina = await volunteer("amina");
    const token = unsubscribeToken(keys, amina.personId);
    expect(await unsubscribe({ db: app.db, keys }, token.slice(0, -2) + "xx")).toBe(false);
    expect(await unsubscribe({ db: app.db, keys }, `${crypto.randomUUID()}.${token.split(".")[1]}`)).toBe(false);
    expect(await unsubscribe({ db: app.db, keys: testKeys() }, token)).toBe(false);
  });
});

describe("EML-3: no sensitive details in email", () => {
  test("EML-3: no template carries health notes, emergency contacts or guardian details", async () => {
    const { TEMPLATES } = await import("@/email/templates");
    expect(JSON.stringify(TEMPLATES)).not.toMatch(/health|emergency|guardian|phone|address|birth/i);
  });
});

describe("AUD-3, EML-1: the mail server's health", () => {
  test("AUD-3: the hourly check records whether the mail server answers", async () => {
    await checkEmailHealth(app.db, createTransport({ host: "127.0.0.1", port: MAILPIT_SMTP_PORT, tls: "off", from: "v@example.org" }));
    expect(await getEmailHealth(app.db)).toMatchObject({ ok: true, problem: null });
    await checkEmailHealth(app.db, createTransport({ host: "127.0.0.1", port: 1, tls: "off", from: "v@example.org" }));
    expect(await getEmailHealth(app.db)).toMatchObject({ ok: false, problem: expect.stringMatching(/^E[A-Z]+$/) });
    await checkEmailHealth(app.db, null);
    expect(await getEmailHealth(app.db)).toMatchObject({ ok: false, problem: "not-configured" });
    await recordEmailHealth(app.db, true);
    expect((await getEmailHealth(app.db)).lastOkAt).toBeInstanceOf(Date);
  });

  test("EML-5: announcements reach the inbox with one-click unsubscribe headers", async () => {
    await clearMailpit();
    await volunteer("amina");
    await announce(as(staff), { subject: "Volunteers' party", body: "Join us on Friday." }, ORIGIN);
    await sendDueEmails(app.db, keys, createTransport({ host: "127.0.0.1", port: MAILPIT_SMTP_PORT, tls: "off", from: "v@example.org" }), "v@example.org");
    const list = (await (await fetch(`${MAILPIT_API}/messages`)).json()) as { messages: { ID: string }[] };
    const headers = (await (await fetch(`${MAILPIT_API}/message/${list.messages[0]!.ID}/headers`)).json()) as Record<string, string[]>;
    expect(headers["List-Unsubscribe"]![0]).toMatch(new RegExp(`^<${ORIGIN}/api/unsubscribe/[0-9a-f-]{36}\\.[A-Za-z0-9_-]+>$`));
    expect(headers["List-Unsubscribe-Post"]).toEqual(["List-Unsubscribe=One-Click"]);
  });
});
