import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, test } from "vitest";
import type { Caller } from "@/access/roles";
import { addRole, createEvent, getPortalEvent, getTeamEvent, signUpForRole, type EventInput } from "@/data/events";
import {
  addToRoster,
  adjustHours,
  cancelOwnSignup,
  getRoster,
  hoursReport,
  markAttendance,
  markRestAttended,
  mySignups,
  volunteerActivity,
  removeFromRoster,
} from "@/data/participation";
import { createPerson, erasePerson } from "@/data/people";
import { auditLog, eventSignups } from "@/data/schema";
import { getSettings, updateSettings } from "@/data/settings";
import { owner, reset, testKeys } from "./env";
import { ORIGIN, app, queued, system } from "./helpers";

const keys = testKeys();
const admin: Caller = { kind: "person", personId: crypto.randomUUID(), role: "admin", steppedUpAt: new Date() };
const staff: Caller = { kind: "person", personId: crypto.randomUUID(), role: "staff", steppedUpAt: new Date() };
const viewer: Caller = { kind: "person", personId: crypto.randomUUID(), role: "viewer", steppedUpAt: new Date() };
const as = (caller: Caller) => ({ caller, db: app.db, keys });
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const base: EventInput = { title: "Beach clean-up", description: "Pick up litter along the shore.", date: day(10), startTime: "09:00", endTime: "12:00", location: "East Beach", tags: "", visibility: "public" };

async function volunteer(name: string, extra: Record<string, string> = {}) {
  const { id } = await createPerson(as(system), { kind: "volunteer", role: "volunteer", email: `${name}@example.org`, fullName: name });
  if (extra.phone || extra.health) {
    const { encryptOptional } = await import("@/crypto/envelope");
    const { loadDataKey } = await import("@/data/keys");
    const key = await loadDataKey(app.db, keys, id);
    await owner.db.execute(sql`UPDATE people SET phone = ${encryptOptional(key, { table: "people", column: "phone", rowId: id }, extra.phone)},
      health_notes = ${encryptOptional(key, { table: "people", column: "health_notes", rowId: id }, extra.health)} WHERE id = ${id}`);
  }
  return { kind: "person", personId: id, role: "volunteer", steppedUpAt: new Date() } as Caller & { personId: string };
}

async function event(input: Partial<EventInput> = {}, capacity = 3) {
  const id = await createEvent(as(staff), { ...base, ...input });
  await addRole(as(staff), id, { name: "Picker", capacity });
  const roleId = (await getTeamEvent(as(staff), id))!.roles[0]!.id;
  return { id, roleId };
}

const signupOf = async (personId: string) => (await app.db.select().from(eventSignups).where(eq(eventSignups.personId, personId)))[0]!;

beforeEach(async () => {
  await reset();
  await owner.db.execute(sql`UPDATE settings SET time_zone = 'Asia/Singapore', cancellation_cutoff_hours = 24`);
});
afterAll(() => app.pool.end());

describe("SGN-2, SGN-3: cancelling", () => {
  test("SGN-2, SGN-3: a volunteer cancels before the cut-off, frees the place and is emailed", async () => {
    const { id, roleId } = await event({}, 1);
    const amina = await volunteer("amina");
    await signUpForRole(as(amina), roleId, ORIGIN);
    const s = await signupOf(amina.personId);
    expect(await cancelOwnSignup(as(amina), s.id, ORIGIN)).toBe("cancelled");
    expect(await queued(keys, amina.personId)).toContainEqual(expect.objectContaining({ template: "signup-cancelled", payload: expect.objectContaining({ role: "Picker" }) }));
    expect((await getPortalEvent({ caller: amina, db: app.db }, id))!.roles[0]!.free).toBe(1);
    // They can sign up again.
    expect((await signUpForRole(as(amina), roleId, ORIGIN)).outcome).toBe("signed-up");
  });

  test("SGN-2: after the cut-off, volunteers can't cancel themselves; the organisation sets the cut-off", async () => {
    const { roleId } = await event({ date: day(0), startTime: "23:58", endTime: "23:59" });
    const amina = await volunteer("amina");
    // The event starts within 24 hours.
    await owner.db.execute(sql`UPDATE events SET starts_at = now() + interval '20 hours', ends_at = now() + interval '22 hours'`);
    await signUpForRole(as(amina), roleId, ORIGIN);
    const s = await signupOf(amina.personId);
    expect((await mySignups(as(amina))).upcoming[0]!.canCancel).toBe(false);
    expect(await cancelOwnSignup(as(amina), s.id, ORIGIN)).toBe("too-late");
    const settings = await getSettings({ caller: system, db: app.db });
    await updateSettings(as(admin), { ...settings, cancellationCutoffHours: 12 });
    expect(await cancelOwnSignup(as(amina), s.id, ORIGIN)).toBe("cancelled");
  });

  test("ACC-2: a volunteer can't cancel someone else's sign-up", async () => {
    const { roleId } = await event();
    const amina = await volunteer("amina");
    const kofi = await volunteer("kofi");
    await signUpForRole(as(amina), roleId, ORIGIN);
    expect(await cancelOwnSignup(as(kofi), (await signupOf(amina.personId)).id, ORIGIN)).toBe("not-found");
  });
});

describe("SGN-5, STF-3: rosters", () => {
  test("SGN-5, STF-3: staff see contact and health details; viewers see names only", async () => {
    const { id, roleId } = await event();
    const amina = await volunteer("amina", { phone: "+6581234567", health: "Asthma: carries an inhaler" });
    await signUpForRole(as(amina), roleId, ORIGIN);
    const forStaff = (await getRoster(as(staff), id))!.roles[0]!.entries[0]!;
    expect(forStaff).toMatchObject({ name: "amina", email: "amina@example.org", phone: "+6581234567", healthNotes: "Asthma: carries an inhaler" });
    const forViewer = (await getRoster(as(viewer), id))!.roles[0]!.entries[0]!;
    expect(forViewer.name).toBe("amina");
    expect(JSON.stringify(forViewer)).not.toMatch(/example\.org|8123|Asthma/);
  });

  test("AUD-1: viewing a roster is logged", async () => {
    const { id } = await event();
    await getRoster(as(staff), id);
    const rows = await app.db.select().from(auditLog).where(eq(auditLog.action, "roster.view"));
    expect(rows).toMatchObject([{ actorId: (staff as { personId: string }).personId, subjectId: id }]);
  });

  test("SGN-5: staff add volunteers by email and take them off, and the volunteers are emailed", async () => {
    const { id, roleId } = await event({}, 1);
    const amina = await volunteer("amina");
    await volunteer("kofi");
    expect(await addToRoster(as(staff), roleId, "nobody@example.org", ORIGIN)).toBe("no-volunteer");
    expect(await addToRoster(as(staff), roleId, " AMINA@example.org", ORIGIN)).toBe("added");
    expect(await addToRoster(as(staff), roleId, "amina@example.org", ORIGIN)).toBe("already");
    expect(await addToRoster(as(staff), roleId, "kofi@example.org", ORIGIN)).toBe("full");
    expect(await addToRoster(as(viewer), roleId, "kofi@example.org", ORIGIN).catch((e: Error) => e.message)).toMatch("permission");
    const entry = (await getRoster(as(staff), id))!.roles[0]!.entries[0]!;
    expect(await removeFromRoster(as(staff), entry.signupId, ORIGIN)).toBe(true);
    expect((await queued(keys, amina.personId)).map((m) => m.template)).toEqual(["signup-confirmed", "signup-cancelled"]);
    expect((await getRoster(as(staff), id))!.roles[0]!.entries).toEqual([]);
  });
});

describe("HRS-1, HRS-2, HRS-3: attendance and hours", () => {
  async function pastEventWith(...names: string[]) {
    const { id, roleId } = await event({ date: day(-3), startTime: "09:00", endTime: "12:30" }, 10);
    const people = [];
    for (const n of names) {
      const v = await volunteer(n);
      await addToRoster(as(staff), roleId, `${n}@example.org`, ORIGIN);
      people.push({ ...v, signupId: (await signupOf(v.personId)).id });
    }
    return { id, people };
  }

  test("HRS-1: attendance can't be marked before the event starts", async () => {
    const { roleId } = await event();
    const amina = await volunteer("amina");
    await signUpForRole(as(amina), roleId, ORIGIN);
    expect(await markAttendance(as(staff), (await signupOf(amina.personId)).id, "attended")).toBe("not-started");
  });

  test("HRS-1, HRS-2: attending records the event's length; no-shows and late cancellations record none", async () => {
    const { people } = await pastEventWith("amina", "kofi", "lena");
    const [amina, kofi, lena] = people as [(typeof people)[number], (typeof people)[number], (typeof people)[number]];
    expect(await markAttendance(as(staff), amina.signupId, "attended")).toBe("marked");
    await markAttendance(as(staff), kofi.signupId, "no-show");
    await markAttendance(as(staff), lena.signupId, "late-cancellation");
    expect(await signupOf(amina.personId)).toMatchObject({ status: "attended", minutes: 210 });
    expect(await signupOf(kofi.personId)).toMatchObject({ status: "no-show", minutes: null });
    expect(await signupOf(lena.personId)).toMatchObject({ status: "late-cancellation", minutes: null });
    await expect(markAttendance(as(viewer), amina.signupId, "no-show")).rejects.toThrow("permission");
  });

  test("HRS-1: everyone not yet marked can be marked attended at once, leaving those already marked", async () => {
    const { roleId } = await event();
    const early = await volunteer("early");
    await signUpForRole(as(early), roleId, ORIGIN);
    expect(await markRestAttended(as(staff), (await signupOf(early.personId)).eventId)).toBe("not-started");

    const { id, people } = await pastEventWith("amina", "kofi", "lena");
    const [amina, kofi, lena] = people as [(typeof people)[number], (typeof people)[number], (typeof people)[number]];
    await markAttendance(as(staff), kofi.signupId, "no-show");
    await expect(markRestAttended(as(viewer), id)).rejects.toThrow("permission");
    expect(await markRestAttended(as(staff), id)).toBe(2);
    expect(await signupOf(amina.personId)).toMatchObject({ status: "attended", minutes: 210 });
    expect(await signupOf(lena.personId)).toMatchObject({ status: "attended", minutes: 210 });
    expect(await signupOf(kofi.personId)).toMatchObject({ status: "no-show", minutes: null });
    expect(await markRestAttended(as(staff), id)).toBe(0);
  });

  test("PRV-5, HRS-3: beside a volunteer's record, the team sees their hours, sign-ups and when they last came", async () => {
    const { people } = await pastEventWith("amina");
    const amina = people[0]!;
    await markAttendance(as(staff), amina.signupId, "attended");
    const { roleId } = await event({ title: "Food drive" });
    await signUpForRole(as(amina), roleId, ORIGIN);
    const seen = await volunteerActivity(as(staff), amina.personId);
    expect(seen).toMatchObject({ totalMinutes: 210, programmes: [], certificates: 0 });
    expect(seen.upcoming.map((s) => s.event.title)).toEqual(["Food drive"]);
    expect(seen.past.map((s) => s.status)).toEqual(["attended"]);
    expect(seen.lastCame).toEqual(seen.past[0]!.event.startsAt);
    await expect(volunteerActivity(as(viewer), amina.personId)).rejects.toThrow("permission");
  });

  test("HRS-2: staff adjust hours with a reason, kept encrypted", async () => {
    const { id, people } = await pastEventWith("amina");
    const amina = people[0]!;
    await markAttendance(as(staff), amina.signupId, "attended");
    expect(await adjustHours(as(staff), amina.signupId, 120, "Left early, with thanks")).toBe("saved");
    const row = await signupOf(amina.personId);
    expect(row.minutes).toBe(120);
    expect(row.adjustmentReason).toMatch(/^f1\./);
    expect((await getRoster(as(staff), id))!.roles[0]!.entries[0]).toMatchObject({ minutes: 120, adjustmentReason: "Left early, with thanks" });
  });

  test("VOL-7, HRS-3: a volunteer sees their sign-ups, past ones, and their total hours", async () => {
    const { people } = await pastEventWith("amina");
    const amina = people[0]!;
    await markAttendance(as(staff), amina.signupId, "attended");
    const { roleId } = await event({ title: "Food drive" });
    await signUpForRole(as(amina), roleId, ORIGIN);
    const mine = await mySignups(as(amina));
    expect(mine.upcoming.map((s) => s.event.title)).toEqual(["Food drive"]);
    expect(mine.past).toMatchObject([{ status: "attended", minutes: 210 }]);
    expect(mine.totalMinutes).toBe(210);
    await expect(mySignups(as(staff))).rejects.toThrow("permission");
  });
});

describe("HRS-4, HRS-5: reports", () => {
  test("HRS-4: hours by event and by month, for every team role", async () => {
    const { id } = await event({ date: day(-3) });
    const roleId = (await getTeamEvent(as(staff), id))!.roles[0]!.id;
    for (const n of ["amina", "kofi"]) {
      await volunteer(n);
      await addToRoster(as(staff), roleId, `${n}@example.org`, ORIGIN);
    }
    const roster = (await getRoster(as(staff), id))!.roles[0]!.entries;
    await markAttendance(as(staff), roster[0]!.signupId, "attended");
    await markAttendance(as(staff), roster[1]!.signupId, "no-show");
    const range = { from: new Date(Date.now() - 30 * 86_400_000), to: new Date(Date.now() + 86_400_000) };
    const report = await hoursReport(as(viewer), range);
    expect(report.byEvent).toMatchObject([{ eventId: id, attended: 1, noShows: 1, minutes: 180 }]);
    expect(report.byMonth).toMatchObject([{ events: 1, attended: 1, volunteers: 1, minutes: 180 }]);
    expect(JSON.stringify(report)).not.toMatch(/amina|kofi/);
  });

  test("HRS-5: an erased volunteer's hours stay in the totals, linked to no one", async () => {
    const { id } = await event({ date: day(-3) });
    const roleId = (await getTeamEvent(as(staff), id))!.roles[0]!.id;
    const amina = await volunteer("amina");
    await addToRoster(as(staff), roleId, "amina@example.org", ORIGIN);
    await markAttendance(as(staff), (await signupOf(amina.personId)).id, "attended");
    await erasePerson(as(admin), amina.personId);
    const rows = await app.db.select().from(eventSignups);
    expect(rows).toMatchObject([{ personId: null, minutes: 180, status: "attended" }]);
    const report = await hoursReport(as(staff), { from: new Date(Date.now() - 30 * 86_400_000), to: new Date() });
    expect(report.byMonth[0]).toMatchObject({ minutes: 180, volunteers: 1 });
    expect((await getRoster(as(staff), id))!.roles[0]!.entries).toEqual([]);
  });
});
