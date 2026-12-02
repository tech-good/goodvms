import { asc, eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, test } from "vitest";
import type { Caller } from "@/access/roles";
import { toLocal } from "@/domain/events";
import { addRole, createEvent, getTeamEvent, signUpForRole, type EventInput } from "@/data/events";
import { addMember, markSession } from "@/data/members";
import { queueThankYous, setOwnEmailPreferences } from "@/data/messaging";
import { markAttendance } from "@/data/participation";
import { createPerson } from "@/data/people";
import { createProgramme, type ProgrammeInput } from "@/data/programmes";
import { eventSignups, programmeSessions } from "@/data/schema";
import { render } from "@/email/templates";
import { owner, reset, testKeys } from "./env";
import { ORIGIN, app, queued, system } from "./helpers";

const keys = testKeys();
const staff: Caller = { kind: "person", personId: crypto.randomUUID(), role: "staff", steppedUpAt: new Date() };
const as = (caller: Caller) => ({ caller, db: app.db, keys });
const soon = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
const base: EventInput = { title: "Food drive", description: "Sort donations.", date: soon, startTime: "09:00", endTime: "12:00", location: "Hall", tags: "", visibility: "public" };

async function volunteer(name: string) {
  const { id } = await createPerson(as(system), { kind: "volunteer", role: "volunteer", email: `${name}@example.org`, fullName: name });
  return { kind: "person", personId: id, role: "volunteer", steppedUpAt: new Date(), email: `${name}@example.org` } as Caller & { personId: string; email: string };
}
type Volunteer = Awaited<ReturnType<typeof volunteer>>;

/** An event the volunteer signed up for, which ended `endedHoursAgo` ago, three hours long. */
async function attendedEvent(person: Volunteer, endedHoursAgo: number, input: Partial<EventInput> = {}, status: "attended" | "no-show" = "attended") {
  const id = await createEvent(as(staff), { ...base, ...input });
  await addRole(as(staff), id, { name: "Sorter", capacity: 10 });
  await signUpForRole(as(person), (await getTeamEvent(as(staff), id))!.roles[0]!.id, ORIGIN);
  await owner.db.execute(
    sql`UPDATE events SET starts_at = now() - make_interval(hours => ${endedHoursAgo + 3}), ends_at = now() - make_interval(hours => ${endedHoursAgo}) WHERE id = ${id}`,
  );
  const [signup] = await app.db.select().from(eventSignups).where(eq(eventSignups.eventId, id));
  expect(await markAttendance(as(staff), signup!.id, status)).toBe("marked");
  return { id, signupId: signup!.id };
}

const thanks = async (personId: string) => (await queued(keys, personId)).filter((m) => m.template === "thank-you");

beforeEach(reset);
afterAll(() => app.pool.end());

describe("ENG-1: a thank-you after an event", () => {
  test("ENG-1: a volunteer marked attended is thanked once, with their hours, 2 hours after the end", async () => {
    const amina = await volunteer("amina");
    const event = await attendedEvent(amina, 1);
    expect(await queueThankYous(app.db, keys, ORIGIN)).toBe(0);
    await owner.db.execute(sql`UPDATE events SET starts_at = starts_at - interval '2 hours', ends_at = ends_at - interval '2 hours' WHERE id = ${event.id}`);
    expect(await queueThankYous(app.db, keys, ORIGIN)).toBe(1);
    expect(await queueThankYous(app.db, keys, ORIGIN)).toBe(0);
    expect(await thanks(amina.personId)).toMatchObject([{ payload: { activity: "Food drive", hours: 3, link: expect.stringMatching(new RegExp(`^${ORIGIN}/feedback/e\\.`)) } }]);
  });

  test("ENG-1: marked later than 2 hours after the end, the thank-you goes when they're marked; old attendance and no-shows get none", async () => {
    const amina = await volunteer("amina");
    const kofi = await volunteer("kofi");
    const lena = await volunteer("lena");
    // Ended ten days ago, but only marked now: thanked.
    await attendedEvent(amina, 240);
    // Ended and marked ten days ago, before thank-yous existed: not thanked.
    const old = await attendedEvent(kofi, 240);
    await owner.db.execute(sql`UPDATE event_signups SET marked_at = now() - interval '10 days' WHERE id = ${old.signupId}`);
    await attendedEvent(lena, 5, {}, "no-show");
    expect(await queueThankYous(app.db, keys, ORIGIN)).toBe(1);
    expect(await thanks(amina.personId)).toHaveLength(1);
    expect(await thanks(kofi.personId)).toHaveLength(0);
    expect(await thanks(lena.personId)).toHaveLength(0);
  });

  test("ENG-1: the email thanks them for the event on its day, with their hours", () => {
    const email = render("thank-you", { activity: "Food drive", when: "Saturday 28 November 2026", hours: 2.5, link: `${ORIGIN}/me#hours` }, { organisation: "Harbour Food Bank", recipientName: "Amina" });
    expect(email.subject).toBe("Thank you for volunteering with Harbour Food Bank");
    expect(email.text).toContain("Thank you for coming to Food drive on Saturday 28 November 2026. We've recorded 2.5 hours for you.");
    expect(render("thank-you", { activity: "Food drive", when: "Saturday", hours: 1, link: ORIGIN }, { organisation: "", recipientName: "Amina" }).text).toContain("1 hour for you");
  });
});

describe("ENG-2: turning thank-yous off", () => {
  test("ENG-2: staff turn them off for an event; volunteers opt out of them", async () => {
    const amina = await volunteer("amina");
    const kofi = await volunteer("kofi");
    await attendedEvent(amina, 3, { thankYous: "off" });
    await setOwnEmailPreferences(as(kofi), { announcements: true, thankYous: false });
    await attendedEvent(kofi, 3);
    expect(await queueThankYous(app.db, keys, ORIGIN)).toBe(0);
    await setOwnEmailPreferences(as(kofi), { announcements: true, thankYous: true });
    expect(await queueThankYous(app.db, keys, ORIGIN)).toBe(1);
    expect(await thanks(kofi.personId)).toHaveLength(1);
  });
});

describe("ENG-1, ENG-2: thank-yous after programme sessions", () => {
  const TZ = "Asia/Singapore";
  const day = (offset: number) => toLocal(new Date(Date.now() + offset * 86_400_000), TZ).date;
  const programme = (over: Partial<ProgrammeInput> = {}): ProgrammeInput => ({
    title: "Seniors befriender programme",
    description: "Visit and chat with seniors living alone.",
    location: "Bukit Timah Senior Home",
    tags: "",
    visibility: "public",
    memberLimit: "",
    startDate: day(-2),
    startTime: "00:00",
    endTime: "01:30",
    repeat: "daily",
    interval: 1,
    days: [],
    ends: "count",
    until: "",
    count: 10,
    ...over,
  });

  async function attendedSession(person: Volunteer, over: Partial<ProgrammeInput> = {}) {
    const id = await createProgramme(as(staff), programme(over));
    await addMember(as(staff), id, person.email, [], ORIGIN);
    await owner.db.execute(sql`UPDATE programme_members SET joined_at = now() - interval '5 days'`);
    const [first] = await app.db.select().from(programmeSessions).where(eq(programmeSessions.programmeId, id)).orderBy(asc(programmeSessions.startsAt));
    expect(await markSession(as(staff), first!.id, person.personId, "attended")).toBe("marked");
  }
  beforeEach(async () => {
    await owner.db.execute(sql`UPDATE settings SET time_zone = ${TZ}`);
  });

  test("ENG-1, ENG-2: a member marked attended at a session is thanked once; not when staff turned it off", async () => {
    const amina = await volunteer("amina");
    const kofi = await volunteer("kofi");
    await attendedSession(amina);
    await attendedSession(kofi, { thankYous: "off" });
    expect(await queueThankYous(app.db, keys, ORIGIN)).toBe(1);
    expect(await queueThankYous(app.db, keys, ORIGIN)).toBe(0);
    expect(await thanks(amina.personId)).toMatchObject([{ payload: { activity: "Seniors befriender programme", hours: 1.5 } }]);
    expect(await thanks(kofi.personId)).toHaveLength(0);
  });
});
