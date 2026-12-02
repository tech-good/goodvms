import { asc, eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, test } from "vitest";
import type { Caller } from "@/access/roles";
import { toLocal } from "@/domain/events";
import { weekdayOf } from "@/domain/recurrence";
import { addMember, adjustSessionHours, getMembers, getSessionSheet, markSession, removeMember, setMemberDays } from "@/data/members";
import { hoursReport, mySignups } from "@/data/participation";
import { createPerson } from "@/data/people";
import { eraseOwnAccount, exportOwnData } from "@/data/privacy";
import { createProgramme, type ProgrammeInput } from "@/data/programmes";
import { auditLog, programmeSessions, sessionAttendance } from "@/data/schema";
import { owner, reset, testKeys } from "./env";
import { ORIGIN, app, queued, system } from "./helpers";

const keys = testKeys();
const staff: Caller = { kind: "person", personId: crypto.randomUUID(), role: "staff", steppedUpAt: new Date() };
const viewer: Caller = { kind: "person", personId: crypto.randomUUID(), role: "viewer", steppedUpAt: new Date() };
const as = (caller: Caller) => ({ caller, db: app.db, keys });
const TZ = "Asia/Singapore";
const day = (offset: number) => toLocal(new Date(Date.now() + offset * 86_400_000), TZ).date;

/** Daily from a week ago, so some sessions have started; Tuesdays to Thursdays when weekly. */
const programme = (over: Partial<ProgrammeInput> = {}): ProgrammeInput => ({
  title: "Seniors befriender programme",
  description: "Visit and chat with seniors living alone.",
  location: "Bukit Timah Senior Home",
  tags: "",
  visibility: "public",
  memberLimit: "",
  startDate: day(-7),
  startTime: "00:00",
  endTime: "01:30",
  repeat: "daily",
  interval: 1,
  days: [],
  ends: "count",
  until: "",
  count: 30,
  ...over,
});

async function volunteer(name: string) {
  const { id } = await createPerson(as(system), { kind: "volunteer", role: "volunteer", email: `${name.toLowerCase()}@example.org`, fullName: name });
  return id;
}

async function sessions(programmeId: string) {
  return app.db.select().from(programmeSessions).where(eq(programmeSessions.programmeId, programmeId)).orderBy(asc(programmeSessions.startsAt));
}

beforeEach(async () => {
  await reset();
  await owner.db.execute(sql`UPDATE settings SET time_zone = ${TZ}`);
});
afterAll(() => app.pool.end());

describe("SGN-7, PRG-6: staff manage a programme's members", () => {
  test("SGN-7, SGN-3, PRG-6: staff add volunteers by email up to the limit, and remove them; each is emailed", async () => {
    const id = await createProgramme(as(staff), programme({ memberLimit: 2 }));
    const amina = await volunteer("Amina");
    await volunteer("Ben");
    await volunteer("Chen");
    await createPerson(as(system), { kind: "team", role: "staff", email: "kofi@example.org", fullName: "Kofi" });

    expect(await addMember(as(staff), id, "amina@example.org", [], ORIGIN)).toBe("joined");
    expect(await addMember(as(staff), id, "amina@example.org", [], ORIGIN)).toBe("already");
    expect(await addMember(as(staff), id, "kofi@example.org", [], ORIGIN)).toBe("no-volunteer");
    expect(await addMember(as(staff), id, "nobody@example.org", [], ORIGIN)).toBe("no-volunteer");
    expect(await addMember(as(staff), id, "ben@example.org", [], ORIGIN)).toBe("joined");
    expect(await addMember(as(staff), id, "chen@example.org", [], ORIGIN)).toBe("full");
    await expect(addMember(as(viewer), id, "chen@example.org", [], ORIGIN)).rejects.toThrow("permission");

    const members = (await getMembers(as(staff), id))!;
    expect(members.map((m) => [m.name, m.email])).toEqual([
      ["Amina", "amina@example.org"],
      ["Ben", "ben@example.org"],
    ]);
    // STF-3: viewers see names only.
    expect((await getMembers(as(viewer), id))!.map((m) => Object.keys(m).sort())).toEqual([
      ["days", "joinedAt", "memberId", "name", "personId"],
      ["days", "joinedAt", "memberId", "name", "personId"],
    ]);

    expect(await removeMember(as(staff), members[0]!.memberId, ORIGIN)).toBe(true);
    expect(await removeMember(as(staff), members[0]!.memberId, ORIGIN)).toBe(false);
    expect(await addMember(as(staff), id, "chen@example.org", [], ORIGIN)).toBe("joined");
    const mail = await queued(keys, amina);
    expect(mail.map((e) => e.template)).toEqual(["programme-joined", "programme-left"]);
    expect(mail[0]!.payload).toMatchObject({ programme: "Seniors befriender programme", place: "Bukit Timah Senior Home", schedule: expect.stringMatching(/^Every day, 00:00–01:30/) });

    const actions = (await app.db.select({ a: auditLog.action }).from(auditLog)).map((r) => r.a);
    expect(actions.filter((a) => a.startsWith("members."))).toEqual(["members.add", "members.add", "members.view", "members.view", "members.remove", "members.add"]);
  });

  test("PRG-7: members of a weekly programme choose their days, and the session's list follows them", async () => {
    const id = await createProgramme(as(staff), programme({ repeat: "weekly", days: ["MO", "TU", "WE", "TH", "FR", "SA", "SU"], ends: "count", count: 30 }));
    await volunteer("Amina");
    await volunteer("Ben");
    const first = (await sessions(id))[0]!;
    const its = weekdayOf(first.occurrence);
    const other = its === "MO" ? "TU" : "MO";
    expect(await addMember(as(staff), id, "amina@example.org", [], ORIGIN)).toBe("joined");
    expect(await addMember(as(staff), id, "ben@example.org", [other], ORIGIN)).toBe("joined");

    const names = async (sessionId: string) => (await getSessionSheet(as(staff), sessionId))!.entries.map((e) => e.name);
    // Members who joined after a session still appear on it, so staff can mark a newcomer.
    expect(await names(first.id)).toEqual(["Amina"]);
    const next = (await sessions(id)).filter((s) => s.startsAt > new Date());
    const onIts = next.find((s) => weekdayOf(s.occurrence) === its)!;
    const onOther = next.find((s) => weekdayOf(s.occurrence) === other)!;
    expect(await names(onIts.id)).toEqual(["Amina"]);
    expect(await names(onOther.id)).toEqual(["Amina", "Ben"]);

    const ben = (await getMembers(as(staff), id))!.find((m) => m.name === "Ben")!;
    expect(await setMemberDays(as(staff), ben.memberId, [its])).toBe("saved");
    expect(await names(onIts.id)).toEqual(["Amina", "Ben"]);
    expect(await names(onOther.id)).toEqual(["Amina"]);
    // Choosing every day is stored as "every session".
    expect(await setMemberDays(as(staff), ben.memberId, ["MO", "TU", "WE", "TH", "FR", "SA", "SU"])).toBe("saved");
    expect((await getMembers(as(staff), id))!.find((m) => m.name === "Ben")!.days).toEqual([]);
    expect(await addMember(as(staff), id, "nobody@example.org", ["XX" as never], ORIGIN)).toBe("no-volunteer");
  });
});

describe("HRS-1, HRS-2: attendance at programme sessions", () => {
  test("HRS-1, HRS-2: once a session starts, staff mark members attended or absent; hours are its length unless adjusted", async () => {
    // Joined before the sessions began: one session started today, at 00:00 local.
    const id = await createProgramme(as(staff), programme({ startDate: day(0), count: 5 }));
    const amina = await volunteer("Amina");
    const ben = await volunteer("Ben");
    await addMember(as(staff), id, "amina@example.org", [], ORIGIN);
    await addMember(as(staff), id, "ben@example.org", [], ORIGIN);
    await owner.db.execute(sql`UPDATE programme_members SET joined_at = now() - interval '2 days'`);
    const [today, tomorrow] = await sessions(id);

    expect(await markSession(as(staff), tomorrow!.id, amina, "attended")).toBe("not-started");
    expect(await markSession(as(staff), today!.id, amina, "attended")).toBe("marked");
    expect(await markSession(as(staff), today!.id, ben, "absent")).toBe("marked");
    await expect(markSession(as(viewer), today!.id, ben, "attended")).rejects.toThrow("permission");

    let sheet = (await getSessionSheet(as(staff), today!.id))!;
    expect(sheet.session.scheduledMinutes).toBe(90);
    expect(sheet.entries.map((e) => [e.name, e.status, e.minutes])).toEqual([
      ["Amina", "attended", 90],
      ["Ben", "absent", null],
    ]);
    const attendance = sheet.entries[0]!.attendanceId!;
    expect(await adjustSessionHours(as(staff), attendance, 60, "Left at half past")).toBe("saved");
    expect(await adjustSessionHours(as(staff), sheet.entries[1]!.attendanceId!, 60, "Not there")).toBe("not-attended");
    sheet = (await getSessionSheet(as(staff), today!.id))!;
    expect(sheet.entries[0]).toMatchObject({ minutes: 60, adjustmentReason: "Left at half past" });
    // The reason is stored encrypted.
    expect((await app.db.select().from(sessionAttendance).where(eq(sessionAttendance.id, attendance)))[0]!.adjustmentReason).not.toContain("half past");

    // Someone who has left still shows, with their attendance, marked as no longer expected.
    const benMember = (await getMembers(as(staff), id))!.find((m) => m.name === "Ben")!;
    await removeMember(as(staff), benMember.memberId, ORIGIN);
    expect(await markSession(as(staff), today!.id, ben, "unmarked")).toBe("marked");
    sheet = (await getSessionSheet(as(staff), today!.id))!;
    expect(sheet.entries.map((e) => [e.name, e.status, e.extra])).toEqual([
      ["Amina", "attended", false],
      ["Ben", null, false],
    ]);
  });
});

describe("HRS-3, HRS-4, HRS-5, PRV-4, PRV-6: programme hours, the data download and erasure", () => {
  test("HRS-3, HRS-4, PRV-4: session hours count in the volunteer's total, the reports and their download", async () => {
    const id = await createProgramme(as(staff), programme({ startDate: day(-3), count: 3 }));
    const amina = await volunteer("Amina");
    await addMember(as(staff), id, "amina@example.org", [], ORIGIN);
    const [first, second] = await sessions(id);
    await markSession(as(staff), first!.id, amina, "attended");
    await markSession(as(staff), second!.id, amina, "absent");
    const me: Caller = { kind: "person", personId: amina, role: "volunteer", steppedUpAt: new Date() };

    const mine = await mySignups(as(me));
    expect(mine.totalMinutes).toBe(90);
    expect(mine.sessions.map((s) => [s.programme, s.status, s.minutes])).toEqual([
      ["Seniors befriender programme", "absent", null],
      ["Seniors befriender programme", "attended", 90],
    ]);

    const report = await hoursReport(as(viewer), { from: new Date(Date.now() - 10 * 86_400_000), to: new Date() });
    expect(report.byProgramme).toEqual([{ programmeId: id, title: "Seniors befriender programme", sessions: 2, attended: 1, absences: 1, minutes: 90 }]);
    expect(report.byMonth.reduce((n, m) => n + m.minutes, 0)).toBe(90);
    expect(report.byMonth.reduce((n, m) => n + m.sessions, 0)).toBe(1);
    expect(JSON.stringify(report)).not.toMatch(/amina/i);

    const download = await exportOwnData(as(me));
    expect(download.programmes).toEqual([expect.objectContaining({ programme: "Seniors befriender programme", status: "member", days: [] })]);
    expect(download.sessions.map((s) => [s.status, s.hours])).toEqual([
      ["attended", 1.5],
      ["absent", null],
    ]);
  });

  test("HRS-5, PRV-6: erasing a member ends their membership and keeps their hours, linked to no one", async () => {
    const id = await createProgramme(as(staff), programme({ startDate: day(-3), count: 3, memberLimit: 1 }));
    const amina = await volunteer("Amina");
    await volunteer("Ben");
    await addMember(as(staff), id, "amina@example.org", [], ORIGIN);
    const [first] = await sessions(id);
    await markSession(as(staff), first!.id, amina, "attended");
    const attendance = (await getSessionSheet(as(staff), first!.id))!.entries[0]!.attendanceId!;
    await adjustSessionHours(as(staff), attendance, 60, "Left at half past");

    const me: Caller = { kind: "person", personId: amina, role: "volunteer", steppedUpAt: new Date() };
    await eraseOwnAccount(as(me));
    const [row] = await app.db.select().from(sessionAttendance).where(eq(sessionAttendance.id, attendance));
    expect(row).toMatchObject({ personId: null, minutes: 60, adjustmentReason: null });
    // The place is free again.
    expect(await addMember(as(staff), id, "ben@example.org", [], ORIGIN)).toBe("joined");
    const report = await hoursReport(as(staff), { from: new Date(Date.now() - 10 * 86_400_000), to: new Date() });
    expect(report.byProgramme[0]).toMatchObject({ attended: 1, minutes: 60 });
  });
});
