import { asc, eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, test } from "vitest";
import type { Caller } from "@/access/roles";
import { addRole, createEvent, getTeamEvent, signUpForRole, type EventInput } from "@/data/events";
import { feedbackPrompt, feedbackSummary, feedbackToken, listFollowUps, markFollowedUp, openFollowUpCount, recordFeedback, sendFollowUpDigest, updateFollowUps } from "@/data/followup";
import { addMember, markSession, removeMember, getMembers } from "@/data/members";
import { queueThankYous } from "@/data/messaging";
import { markAttendance } from "@/data/participation";
import { createPerson } from "@/data/people";
import { eraseOwnAccount, exportOwnData } from "@/data/privacy";
import { createProgramme, type ProgrammeInput } from "@/data/programmes";
import { eventSignups, feedback, followUps, programmeSessions } from "@/data/schema";
import { toLocal } from "@/domain/events";
import { owner, reset, testKeys } from "./env";
import { ORIGIN, app, queued, system } from "./helpers";

const keys = testKeys();
const staff: Caller = { kind: "person", personId: crypto.randomUUID(), role: "staff", steppedUpAt: new Date() };
const viewer: Caller = { kind: "person", personId: crypto.randomUUID(), role: "viewer", steppedUpAt: new Date() };
const as = (caller: Caller) => ({ caller, db: app.db, keys });
const soon = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
const base: EventInput = { title: "Food drive", description: "Sort donations.", date: soon, startTime: "09:00", endTime: "12:00", location: "Hall", tags: "", visibility: "public" };

async function volunteer(name: string) {
  const { id } = await createPerson(as(system), { kind: "volunteer", role: "volunteer", email: `${name.toLowerCase()}@example.org`, fullName: name });
  return { kind: "person", personId: id, role: "volunteer", steppedUpAt: new Date(), email: `${name.toLowerCase()}@example.org` } as Caller & { personId: string; email: string };
}
type Volunteer = Awaited<ReturnType<typeof volunteer>>;

/** An event `daysAgo` days ago, three hours long, that these volunteers attended. */
async function pastEvent(daysAgo: number, attended: Volunteer[], title = "Food drive") {
  const id = await createEvent(as(staff), { ...base, title });
  await addRole(as(staff), id, { name: "Sorter", capacity: 20 });
  const roleId = (await getTeamEvent(as(staff), id))!.roles[0]!.id;
  for (const v of attended) await signUpForRole(as(v), roleId, ORIGIN);
  await owner.db.execute(sql`UPDATE events SET starts_at = now() - make_interval(days => ${daysAgo}, hours => 3), ends_at = now() - make_interval(days => ${daysAgo}) WHERE id = ${id}`);
  for (const s of await app.db.select().from(eventSignups).where(eq(eventSignups.eventId, id))) expect(await markAttendance(as(staff), s.id, "attended")).toBe("marked");
  return id;
}

beforeEach(reset);
afterAll(() => app.pool.end());

describe("ENG-3: how was it?", () => {
  test("ENG-3: the thank-you's link opens a page that records nothing; a choice and a comment are saved, encrypted, and can be changed", async () => {
    const amina = await volunteer("Amina");
    const id = await pastEvent(0, [amina]);
    await owner.db.execute(sql`UPDATE events SET starts_at = now() - interval '6 hours', ends_at = now() - interval '3 hours' WHERE id = ${id}`);
    expect(await queueThankYous(app.db, keys, ORIGIN)).toBe(1);
    const [email] = (await queued(keys, amina.personId)).filter((m) => m.template === "thank-you");
    const token = String(email!.payload.link).split("/feedback/")[1]!;
    expect(await feedbackPrompt({ db: app.db, keys }, token)).toMatchObject({ title: "Food drive", rating: null });
    expect(await app.db.select().from(feedback)).toEqual([]);

    expect(await recordFeedback({ db: app.db, keys }, { token, rating: "ok", comment: "The queue was long" })).toBe("saved");
    expect(await recordFeedback({ db: app.db, keys }, { token, rating: "great", comment: "Lovely team" })).toBe("saved");
    const rows = await app.db.select().from(feedback);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.comment).not.toContain("Lovely");
    expect(await feedbackSummary(as(staff), { eventId: id })).toMatchObject({ counts: { great: 1, ok: 0, "not-great": 0 }, comments: [{ rating: "great", comment: "Lovely team" }] });
    await expect(feedbackSummary(as(viewer), { eventId: id })).rejects.toThrow("permission");
    expect((await exportOwnData(as(amina))).feedback).toMatchObject([{ for: "Food drive", rating: "great", comment: "Lovely team" }]);
  });

  test("ENG-3: a forged or altered link, or one older than 30 days, is refused", async () => {
    const amina = await volunteer("Amina");
    const id = await pastEvent(1, [amina]);
    const [signup] = await app.db.select().from(eventSignups).where(eq(eventSignups.eventId, id));
    const token = feedbackToken(keys, { kind: "e", id: signup!.id });
    // Not thanked yet: there's nothing to rate.
    expect(await recordFeedback({ db: app.db, keys }, { token, rating: "great" })).toBe("expired");
    await owner.db.execute(sql`UPDATE event_signups SET thanked_at = now() - interval '31 days'`);
    expect(await recordFeedback({ db: app.db, keys }, { token, rating: "great" })).toBe("expired");
    await owner.db.execute(sql`UPDATE event_signups SET thanked_at = now()`);
    expect(await recordFeedback({ db: app.db, keys }, { token: token.slice(0, -2) + "xx", rating: "great" })).toBe("expired");
    expect(await recordFeedback({ db: app.db, keys }, { token: feedbackToken(testKeys(), { kind: "e", id: signup!.id }), rating: "great" })).toBe("expired");
    expect(await recordFeedback({ db: app.db, keys }, { token, rating: "not-great" })).toBe("saved");
  });

  test("ENG-3, HRS-5: erasing a volunteer removes their comment and keeps their rating in the counts", async () => {
    const amina = await volunteer("Amina");
    const id = await pastEvent(1, [amina]);
    await owner.db.execute(sql`UPDATE event_signups SET thanked_at = now()`);
    const [signup] = await app.db.select().from(eventSignups).where(eq(eventSignups.eventId, id));
    await recordFeedback({ db: app.db, keys }, { token: feedbackToken(keys, { kind: "e", id: signup!.id }), rating: "ok", comment: "Fine" });
    await eraseOwnAccount(as(amina));
    expect(await feedbackSummary(as(staff), { eventId: id })).toEqual({ counts: { great: 0, ok: 1, "not-great": 0 }, comments: [] });
  });
});

describe("ENG-4: who to follow up", () => {
  test("ENG-4: a volunteer at 3 events in the past 6 months and none in 2 is listed, once; one coming back leaves the list", async () => {
    const amina = await volunteer("Amina");
    const kofi = await volunteer("Kofi");
    const lena = await volunteer("Lena");
    // Amina: three events, 3 to 5 months ago. Kofi: the same, and one last week. Lena: only two.
    for (const days of [150, 120, 90]) await pastEvent(days, [amina, kofi]);
    await pastEvent(7, [kofi]);
    for (const days of [120, 90]) await pastEvent(days, [lena]);
    expect(await updateFollowUps(app.db)).toEqual({ added: 1, closed: 0 });
    expect(await updateFollowUps(app.db)).toEqual({ added: 0, closed: 0 });
    const { open } = await listFollowUps(as(staff));
    expect(open).toMatchObject([{ name: "Amina", kind: "events", email: "amina@example.org" }]);
    expect(await openFollowUpCount(as(staff))).toBe(1);

    // Back for another event: off the list.
    await pastEvent(1, [amina]);
    expect(await updateFollowUps(app.db)).toEqual({ added: 0, closed: 1 });
    expect((await listFollowUps(as(staff))).open).toEqual([]);
  });

  test("ENG-4: someone signed up for an upcoming event isn't listed", async () => {
    const amina = await volunteer("Amina");
    for (const days of [150, 120, 90]) await pastEvent(days, [amina]);
    const upcoming = await createEvent(as(staff), base);
    await addRole(as(staff), upcoming, { name: "Sorter", capacity: 5 });
    await signUpForRole(as(amina), (await getTeamEvent(as(staff), upcoming))!.roles[0]!.id, ORIGIN);
    expect(await updateFollowUps(app.db)).toEqual({ added: 0, closed: 0 });
  });

  test("ENG-4: a member who missed their last 3 marked sessions, after attending 3, is listed; unmarked sessions don't count; leaving takes them off", async () => {
    const TZ = "Asia/Singapore";
    await owner.db.execute(sql`UPDATE settings SET time_zone = ${TZ}`);
    const day = (offset: number) => toLocal(new Date(Date.now() + offset * 86_400_000), TZ).date;
    const programme: ProgrammeInput = { title: "Befriending", description: "Visits.", location: "Home", tags: "", visibility: "public", memberLimit: "", startDate: day(-12), startTime: "00:00", endTime: "01:00", repeat: "daily", interval: 1, days: [], ends: "count", count: 10 };
    const pid = await createProgramme(as(staff), programme);
    const amina = await volunteer("Amina");
    const kofi = await volunteer("Kofi");
    for (const v of [amina, kofi]) await addMember(as(staff), pid, v.email, [], ORIGIN);
    await owner.db.execute(sql`UPDATE programme_members SET joined_at = now() - interval '20 days'`);
    const sessions = await app.db.select().from(programmeSessions).where(eq(programmeSessions.programmeId, pid)).orderBy(asc(programmeSessions.startsAt));
    // Sessions 1-3: both came. Sessions 4-5: Kofi came, Amina absent. Session 6: not marked at all.
    for (const s of sessions.slice(0, 3)) for (const v of [amina, kofi]) await markSession(as(staff), s.id, v.personId, "attended");
    for (const s of sessions.slice(3, 5)) {
      await markSession(as(staff), s.id, kofi.personId, "attended");
      await markSession(as(staff), s.id, amina.personId, "absent");
    }
    // Two marked misses, and an unmarked session: not yet.
    expect(await updateFollowUps(app.db)).toEqual({ added: 0, closed: 0 });
    // A third marked miss.
    await markSession(as(staff), sessions[6]!.id, kofi.personId, "attended");
    expect(await updateFollowUps(app.db)).toEqual({ added: 1, closed: 0 });
    expect((await listFollowUps(as(staff))).open).toMatchObject([{ name: "Amina", kind: "programme", programme: "Befriending" }]);
    // Leaving the programme takes her off.
    const member = (await getMembers(as(staff), pid))!.find((m) => m.name === "Amina")!;
    expect(await removeMember(as(staff), member.memberId, ORIGIN)).toBe(true);
    expect(await updateFollowUps(app.db)).toEqual({ added: 0, closed: 1 });
  });
});

describe("ENG-5, ENG-6: the digest and the page", () => {
  test("ENG-5: new names go in the weekly digest, once, to admins and staff, as a count; marking followed up keeps a note and doesn't list them again", async () => {
    const { id: rosaId } = await createPerson(as(system), { kind: "team", role: "admin", email: "rosa@example.org", fullName: "Rosa" });
    const { id: kofiStaff } = await createPerson(as(system), { kind: "team", role: "staff", email: "kofi.staff@example.org", fullName: "Kofi" });
    const { id: vera } = await createPerson(as(system), { kind: "team", role: "viewer", email: "vera@example.org", fullName: "Vera" });
    const amina = await volunteer("Amina");
    for (const days of [150, 120, 90]) await pastEvent(days, [amina]);
    await updateFollowUps(app.db);
    expect(await sendFollowUpDigest(app.db, keys, ORIGIN)).toBe(1);
    expect(await sendFollowUpDigest(app.db, keys, ORIGIN)).toBe(0);
    const digest = (await queued(keys)).filter((m) => m.template === "follow-up-digest");
    expect(digest.map((m) => m.personId).sort()).toEqual([rosaId, kofiStaff].sort());
    expect(digest[0]!.payload).toEqual({ count: 1, link: `${ORIGIN}/team/follow-up` });
    expect(digest.some((m) => m.personId === vera)).toBe(false);
    // Nothing goes to the volunteer.
    expect((await queued(keys, amina.personId)).filter((m) => m.template === "follow-up-digest")).toEqual([]);

    const staffKofi: Caller = { kind: "person", personId: kofiStaff, role: "staff", steppedUpAt: new Date() };
    const [entry] = (await listFollowUps(as(staffKofi))).open;
    expect(await markFollowedUp(as(staffKofi), { followUpId: entry!.id, note: "Rang her: back next month" })).toBe(true);
    expect(await markFollowedUp(as(staffKofi), { followUpId: entry!.id })).toBe(false);
    const after = await listFollowUps(as(staffKofi));
    expect(after.open).toEqual([]);
    expect(after.done).toMatchObject([{ name: "Amina", closedBy: "Kofi", note: "Rang her: back next month" }]);
    const [row] = await app.db.select().from(followUps);
    expect(row!.note).not.toContain("back next month");
    // The same absence isn't listed again.
    expect(await updateFollowUps(app.db)).toEqual({ added: 0, closed: 0 });
  });

  test("ENG-6: only admins and staff see the list or mark it", async () => {
    await expect(listFollowUps(as(viewer))).rejects.toThrow("permission");
    const amina = await volunteer("Amina");
    await expect(listFollowUps(as(amina))).rejects.toThrow("permission");
    await expect(markFollowedUp(as(viewer), { followUpId: crypto.randomUUID() })).rejects.toThrow("permission");
  });
});
