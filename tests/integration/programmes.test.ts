import { and, asc, eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, test } from "vitest";
import type { Caller } from "@/access/roles";
import { toLocal } from "@/domain/events";
import { WEEKDAYS, weekdayOf } from "@/domain/recurrence";
import { createPerson } from "@/data/people";
import {
  cancelProgramme,
  changeSession,
  createProgramme,
  extendAllSessions,
  getTeamProgramme,
  inputOf,
  listTeamProgrammes,
  setSessionCancelled,
  updateProgramme,
  type ProgrammeInput,
} from "@/data/programmes";
import { auditLog, programmeMembers, programmes, programmeSessions, sessionAttendance } from "@/data/schema";
import { owner, reset, testKeys } from "./env";
import { ORIGIN, app, queued, system } from "./helpers";

const keys = testKeys();
const staff: Caller = { kind: "person", personId: crypto.randomUUID(), role: "staff", steppedUpAt: new Date() };
const viewer: Caller = { kind: "person", personId: crypto.randomUUID(), role: "viewer", steppedUpAt: new Date() };
const as = (caller: Caller) => ({ caller, db: app.db, keys });
const TZ = "Asia/Singapore";

/** A local date some days from today, in the organisation's time zone. */
const day = (offset: number) => toLocal(new Date(Date.now() + offset * 86_400_000), TZ).date;

const befriending: ProgrammeInput = {
  title: "Seniors befriender programme",
  description: "Visit and chat with seniors living alone.",
  location: "Bukit Timah Senior Home",
  tags: "Seniors",
  visibility: "public",
  memberLimit: "",
  startDate: day(1),
  startTime: "09:00",
  endTime: "11:00",
  repeat: "daily",
  interval: 1,
  days: [],
  ends: "count",
  until: "",
  count: 10,
};

async function sessionsOf(id: string) {
  return app.db.select().from(programmeSessions).where(eq(programmeSessions.programmeId, id)).orderBy(asc(programmeSessions.startsAt));
}

async function member(programmeId: string, name: string, days: string[] = []) {
  const { id } = await createPerson(as(system), { kind: "volunteer", role: "volunteer", email: `${name}@example.org`, fullName: name });
  await owner.db.insert(programmeMembers).values({ programmeId, personId: id, days });
  return id;
}

beforeEach(async () => {
  await reset();
  await owner.db.execute(sql`UPDATE settings SET time_zone = ${TZ}`);
});
afterAll(() => app.pool.end());

describe("PRG-1, PRG-2: programmes and their sessions", () => {
  test("PRG-1, PRG-2: staff create a programme; its sessions follow the schedule at local times; viewers can't create", async () => {
    const id = await createProgramme(as(staff), { ...befriending, repeat: "weekly", days: ["TU", "TH"], ends: "count", count: 6 });
    const p = (await getTeamProgramme(as(staff), id))!;
    expect(p.rrule).toBe("FREQ=WEEKLY;BYDAY=TU,TH;WKST=MO;COUNT=6");
    // The first session is the first Tuesday or Thursday from the date given.
    expect(["TU", "TH"]).toContain(weekdayOf(p.startDate));
    expect(p.startDate >= befriending.startDate).toBe(true);
    expect(p.timeZone).toBe(TZ);
    const sessions = await sessionsOf(id);
    expect(sessions).toHaveLength(6);
    for (const s of sessions) {
      expect(toLocal(s.startsAt, TZ).time).toBe("09:00");
      expect(toLocal(s.endsAt, TZ).time).toBe("11:00");
      expect(["TU", "TH"]).toContain(weekdayOf(s.occurrence));
    }
    expect(p.nextSession?.id).toBe(sessions[0]!.id);
    await expect(createProgramme(as(viewer), befriending)).rejects.toThrow("permission");
  });

  test("PRG-2: an open-ended rule is generated a year ahead, and the worker keeps it there", async () => {
    const id = await createProgramme(as(staff), { ...befriending, repeat: "weekly", days: [weekdayOf(day(1))], ends: "until", until: day(800), count: undefined });
    const count = (await sessionsOf(id)).length;
    expect(count).toBeGreaterThanOrEqual(52);
    expect(count).toBeLessThanOrEqual(54);
    // A day later, the worker adds what has come within the horizon; here, nothing is lost or doubled.
    expect(await extendAllSessions({ db: app.db })).toBe(1);
    expect((await sessionsOf(id)).length).toBe(count);
    await owner.db.delete(programmeSessions).where(eq(programmeSessions.occurrence, (await sessionsOf(id)).at(-1)!.occurrence));
    await extendAllSessions({ db: app.db });
    expect((await sessionsOf(id)).length).toBe(count);
  });

  test("PRG-1: the form's own checks: a weekly programme needs a day, and a schedule must end", async () => {
    await expect(createProgramme(as(staff), { ...befriending, repeat: "weekly", days: [], startDate: "" })).rejects.toThrow();
    await expect(createProgramme(as(staff), { ...befriending, ends: "count", count: undefined })).rejects.toThrow("number of sessions");
    await expect(createProgramme(as(staff), { ...befriending, ends: "until", until: day(-5) })).rejects.toThrow("on or after");
    await expect(createProgramme(as(staff), { ...befriending, endTime: "08:00" })).rejects.toThrow("End after");
  });
});

describe("PRG-3, PRG-5: changing sessions and schedules", () => {
  test("PRG-3, PRG-5: skipping or changing one session leaves the others, and tells that day's members", async () => {
    const id = await createProgramme(as(staff), befriending);
    const [first, second, third] = await sessionsOf(id);
    const everyDay = await member(id, "Amina");
    // PRG-7: Ben comes every day but the skipped session's.
    const onlyOtherDays = await member(id, "Ben", WEEKDAYS.filter((d) => d !== weekdayOf(second!.occurrence)));

    expect(await setSessionCancelled(as(staff), second!.id, true, ORIGIN)).toBe("saved");
    expect(await changeSession(as(staff), third!.id, { date: third!.occurrence, startTime: "14:00", endTime: "16:00", location: "Community Hall" }, ORIGIN)).toBe("saved");
    const after = await sessionsOf(id);
    expect(after.find((s) => s.id === first!.id)).toMatchObject({ status: "scheduled", changed: false, location: null });
    expect(after.find((s) => s.id === second!.id)).toMatchObject({ status: "cancelled" });
    const changed = after.find((s) => s.id === third!.id)!;
    expect(changed).toMatchObject({ changed: true, location: "Community Hall" });
    expect(toLocal(changed.startsAt, TZ).time).toBe("14:00");

    expect((await queued(keys, everyDay)).map((e) => e.template)).toEqual(["session-cancelled", "session-changed"]);
    expect((await queued(keys, onlyOtherDays)).map((e) => e.template)).not.toContain("session-cancelled");
    expect((await queued(keys, everyDay))[1]!.payload).toMatchObject({ programme: "Seniors befriender programme", place: "Community Hall" });

    expect(await setSessionCancelled(as(staff), second!.id, false, ORIGIN)).toBe("saved");
    expect((await sessionsOf(id)).find((s) => s.id === second!.id)!.status).toBe("scheduled");
  });

  test("PRG-3: a new schedule changes future sessions only, keeping those changed on their own and those with attendance", async () => {
    // Started five days ago: five sessions are in the past.
    const id = await createProgramme(as(staff), { ...befriending, startDate: day(-5), count: 12 });
    const sessions = await sessionsOf(id);
    const past = sessions.filter((s) => s.endsAt < new Date());
    expect(past.length).toBeGreaterThanOrEqual(4);
    const future = sessions.filter((s) => s.startsAt > new Date());
    await changeSession(as(staff), future[0]!.id, { date: future[0]!.occurrence, startTime: "13:00", endTime: "15:00", location: befriending.location }, ORIGIN);
    await owner.db.insert(sessionAttendance).values({ sessionId: past[0]!.id, personId: null, status: "attended", minutes: 120 });
    const amina = await member(id, "Amina");

    // Now 10:00 to 12:00, and only 8 sessions in all.
    const p = (await getTeamProgramme(as(staff), id))!;
    expect(await updateProgramme(as(staff), id, { ...(inputOf(p) as unknown as ProgrammeInput), startTime: "10:00", endTime: "12:00", count: 8 }, ORIGIN)).toBe("saved");
    const after = await sessionsOf(id);
    for (const s of after.filter((s) => s.endsAt < new Date())) expect(toLocal(s.startsAt, TZ).time).toBe("09:00");
    const kept = after.find((s) => s.id === future[0]!.id)!;
    expect(toLocal(kept.startsAt, TZ).time).toBe("13:00");
    for (const s of after.filter((s) => s.startsAt > new Date() && !s.changed)) expect(toLocal(s.startsAt, TZ).time).toBe("10:00");
    expect(after).toHaveLength(8);
    expect((await queued(keys, amina)).map((e) => e.template)).toEqual(["programme-changed"]);
    expect((await queued(keys, amina))[0]!.payload.schedule).toMatch(/^Every day, 10:00–12:00, from .*, 8 sessions \(Asia\/Singapore\)$/);

    const actions = (await app.db.select({ a: auditLog.action }).from(auditLog)).map((r) => r.a);
    expect(actions).toEqual(["programme.create", "session.change", "programme.reschedule"]);
  });

  test("PRG-5, PRG-6: cancelling ends the programme's future sessions and tells members; a member limit can't go below the members", async () => {
    const id = await createProgramme(as(staff), { ...befriending, memberLimit: 2 });
    await member(id, "Amina");
    const ben = await member(id, "Ben");
    const p = (await getTeamProgramme(as(staff), id))!;
    expect(p.members).toBe(2);
    expect(await updateProgramme(as(staff), id, { ...(inputOf(p) as unknown as ProgrammeInput), memberLimit: 1 }, ORIGIN)).toBe("limit-below-members");

    expect(await cancelProgramme(as(staff), id)).toBe(true);
    expect(await cancelProgramme(as(staff), id)).toBe(false);
    const sessions = await app.db.select().from(programmeSessions).where(and(eq(programmeSessions.programmeId, id), eq(programmeSessions.status, "scheduled")));
    expect(sessions).toEqual([]);
    expect((await queued(keys, ben)).map((e) => e.template)).toEqual(["programme-cancelled"]);
    expect((await listTeamProgrammes(as(staff))).programmes).toEqual([]);
    expect((await listTeamProgrammes(as(staff), { past: true })).programmes.map((x) => x.id)).toEqual([id]);
    expect((await app.db.select().from(programmes))[0]!.status).toBe("cancelled");
  });
});
