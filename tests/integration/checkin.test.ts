import { asc, eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, test } from "vitest";
import type { Caller } from "@/access/roles";
import { checkInCarried, checkInWithToken, currentDisplay, displayForShortCode, displayView, startCheckIn, stopCheckIn, tokenIsCurrent } from "@/data/checkin";
import { addRole, cancelEvent, createEvent, getTeamEvent, signUpForRole, type EventInput } from "@/data/events";
import { addMember } from "@/data/members";
import { createPerson } from "@/data/people";
import { createProgramme, type ProgrammeInput } from "@/data/programmes";
import { checkinDisplays, eventSignups, programmeSessions, sessionAttendance } from "@/data/schema";
import { redeemLink, requestSignInLink } from "@/data/volunteers";
import { codesFor, stepAt } from "@/domain/checkin";
import { toLocal } from "@/domain/events";
import { owner, reset, testKeys } from "./env";
import { META, ORIGIN, app, queued, system, tokenOf } from "./helpers";

const keys = testKeys();
const staff: Caller = { kind: "person", personId: crypto.randomUUID(), role: "staff", steppedUpAt: new Date() };
const viewer: Caller = { kind: "person", personId: crypto.randomUUID(), role: "viewer", steppedUpAt: new Date() };
const as = (caller: Caller) => ({ caller, db: app.db, keys });
const soon = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
const base: EventInput = { title: "Food drive", description: "Sort donations.", date: soon, startTime: "09:00", endTime: "12:00", location: "Hall", tags: "", visibility: "public" };

async function volunteer(name: string) {
  const { id } = await createPerson(as(system), { kind: "volunteer", role: "volunteer", email: `${name}@example.org`, fullName: name });
  return { kind: "person", personId: id, role: "volunteer", steppedUpAt: new Date(), email: `${name}@example.org` } as Caller & { personId: string; email: string };
}

/** An event starting `startsIn` minutes from now, three hours long, with these volunteers signed up. */
async function eventWith(startsIn: number, signedUp: Awaited<ReturnType<typeof volunteer>>[] = []) {
  const id = await createEvent(as(staff), base);
  await addRole(as(staff), id, { name: "Sorter", capacity: 10 });
  const roleId = (await getTeamEvent(as(staff), id))!.roles[0]!.id;
  for (const v of signedUp) await signUpForRole(as(v), roleId, ORIGIN);
  await owner.db.execute(sql`UPDATE events SET starts_at = now() + make_interval(mins => ${startsIn}), ends_at = now() + make_interval(mins => ${startsIn + 180}) WHERE id = ${id}`);
  return id;
}

const secretOf = async (displayId: string) => (await app.db.select().from(checkinDisplays).where(eq(checkinDisplays.id, displayId)))[0]!.secret;
const currentToken = async (displayId: string) => codesFor(await secretOf(displayId), stepAt(Date.now())).token;

beforeEach(reset);
afterAll(() => app.pool.end());

describe("CHK-1, CHK-2: staff open a check-in display", () => {
  test("CHK-1, CHK-2: a display opens 30 minutes before the start and closes at the end; starting again reuses it", async () => {
    const id = await eventWith(10);
    const started = await startCheckIn(as(staff), { eventId: id });
    expect(started).toEqual({ displayId: expect.any(String) });
    const displayId = (started as { displayId: string }).displayId;
    expect(await startCheckIn(as(staff), { eventId: id })).toEqual({ displayId });
    const [d] = await app.db.select().from(checkinDisplays);
    const [e] = (await owner.db.execute<{ starts_at: Date; ends_at: Date }>(sql`SELECT starts_at, ends_at FROM events WHERE id = ${id}`)).rows;
    expect(new Date(e!.starts_at).getTime() - d!.validFrom.getTime()).toBe(30 * 60_000);
    expect(d!.validUntil.getTime()).toBe(new Date(e!.ends_at).getTime());
    expect(await currentDisplay(as(staff), { eventId: id })).toMatchObject({ id: displayId });
    await expect(startCheckIn(as(viewer), { eventId: id })).rejects.toThrow("permission");
  });

  test("CHK-2: no display for an event that has ended or was cancelled", async () => {
    const ended = await eventWith(-200);
    expect(await startCheckIn(as(staff), { eventId: ended })).toBe("ended");
    const cancelled = await eventWith(60);
    await cancelEvent(as(staff), cancelled, ORIGIN);
    expect(await startCheckIn(as(staff), { eventId: cancelled })).toBe("cancelled");
  });

  test("CHK-2, CHK-3: the display shows the event and a code, and no personal data; before it opens, when it will", async () => {
    const amina = await volunteer("amina");
    const id = await eventWith(10, [amina]);
    const { displayId } = (await startCheckIn(as(staff), { eventId: id })) as { displayId: string };
    const view = await displayView({ db: app.db }, displayId);
    expect(view).toMatchObject({ state: "live", title: "Food drive", short: expect.stringMatching(/^[A-Z0-9]{6}$/) });
    expect(JSON.stringify(view)).not.toMatch(/amina/i);
    const later = await eventWith(120);
    const { displayId: early } = (await startCheckIn(as(staff), { eventId: later })) as { displayId: string };
    expect(await displayView({ db: app.db }, early)).toMatchObject({ state: "early", opensAt: expect.any(Date) });
    expect(await displayView({ db: app.db }, crypto.randomUUID())).toEqual({ state: "unknown" });
  });
});

describe("CHK-4 to CHK-6: volunteers check in", () => {
  test("CHK-4: a signed-up volunteer who scans is marked attended at once, with the event's length; once", async () => {
    const amina = await volunteer("amina");
    const id = await eventWith(-5, [amina]);
    const { displayId } = (await startCheckIn(as(staff), { eventId: id })) as { displayId: string };
    expect(await checkInWithToken(as(amina), displayId, await currentToken(displayId))).toBe("checked-in");
    const [signup] = await app.db.select().from(eventSignups).where(eq(eventSignups.eventId, id));
    expect(signup).toMatchObject({ status: "attended", minutes: 180, markedBy: amina.personId });
    expect(await checkInWithToken(as(amina), displayId, await currentToken(displayId))).toBe("already");
  });

  test("CHK-5: someone not signed up is refused, with no walk-ins", async () => {
    const amina = await volunteer("amina");
    const kofi = await volunteer("kofi");
    const id = await eventWith(-5, [amina]);
    const { displayId } = (await startCheckIn(as(staff), { eventId: id })) as { displayId: string };
    expect(await checkInWithToken(as(kofi), displayId, await currentToken(displayId))).toBe("not-signed-up");
    expect(await app.db.select().from(eventSignups).where(eq(eventSignups.personId, kofi.personId))).toEqual([]);
  });

  test("CHK-3, CHK-6: an old code, a stopped display, or one not yet open, is refused", async () => {
    const amina = await volunteer("amina");
    const id = await eventWith(-5, [amina]);
    const { displayId } = (await startCheckIn(as(staff), { eventId: id })) as { displayId: string };
    const old = codesFor(await secretOf(displayId), stepAt(Date.now()) - 2).token;
    expect(await checkInWithToken(as(amina), displayId, old)).toBe("closed");
    expect(await tokenIsCurrent({ db: app.db }, displayId, old)).toBe(false);
    const token = await currentToken(displayId);
    expect(await stopCheckIn(as(staff), displayId)).toEqual({ eventId: id });
    expect(await checkInWithToken(as(amina), displayId, token)).toBe("closed");
    expect(await displayView({ db: app.db }, displayId)).toMatchObject({ state: "stopped" });

    const later = await eventWith(120, [amina]);
    const { displayId: early } = (await startCheckIn(as(staff), { eventId: later })) as { displayId: string };
    expect(await checkInWithToken(as(amina), early, await currentToken(early))).toBe("closed");
    expect(await checkInCarried(as(amina), early)).toBe("closed");
  });

  test("CHK-4: the typed short code finds its live display", async () => {
    const id = await eventWith(-5);
    const { displayId } = (await startCheckIn(as(staff), { eventId: id })) as { displayId: string };
    const { short } = codesFor(await secretOf(displayId), stepAt(Date.now()));
    expect(await displayForShortCode({ db: app.db }, short.toLowerCase())).toBe(displayId);
    expect(await displayForShortCode({ db: app.db }, "AAAAAA")).toBeNull();
  });

  test("ACC-2: team members can't check in as volunteers", async () => {
    const id = await eventWith(-5);
    const { displayId } = (await startCheckIn(as(staff), { eventId: id })) as { displayId: string };
    await expect(checkInWithToken(as(staff), displayId, await currentToken(displayId))).rejects.toThrow();
  });
});

describe("CHK-4: checking in after signing in", () => {
  test("CHK-4: the sign-in link carries the check-in, and finishes it while the display is live", async () => {
    const amina = await volunteer("amina");
    const id = await eventWith(-5, [amina]);
    const { displayId } = (await startCheckIn(as(staff), { eventId: id })) as { displayId: string };
    await requestSignInLink({ db: app.db, keys, origin: ORIGIN }, amina.email, { checkinId: displayId });
    const [link] = (await queued(keys, amina.personId)).filter((m) => m.template === "sign-in-link");
    const redeemed = await redeemLink({ db: app.db, keys }, tokenOf(link!.payload.link), META);
    expect(redeemed?.intentCheckinId).toBe(displayId);
    expect(await checkInCarried(as(amina), displayId)).toBe("checked-in");
  });
});

describe("CHK-1, CHK-4: programme sessions", () => {
  const TZ = "Asia/Singapore";
  const day = (offset: number) => toLocal(new Date(Date.now() + offset * 86_400_000), TZ).date;

  test("CHK-4, CHK-5: a member checks in to a session; someone who isn't a member is refused", async () => {
    await owner.db.execute(sql`UPDATE settings SET time_zone = ${TZ}`);
    const amina = await volunteer("amina");
    const kofi = await volunteer("kofi");
    const programme: ProgrammeInput = { title: "Befriending", description: "Visits.", location: "Home", tags: "", visibility: "public", memberLimit: "", startDate: day(1), startTime: "10:00", endTime: "11:30", repeat: "once", interval: 1, days: [], ends: "until", until: "", count: undefined };
    const pid = await createProgramme(as(staff), programme);
    await addMember(as(staff), pid, amina.email, [], ORIGIN);
    const [session] = await app.db.select().from(programmeSessions).where(eq(programmeSessions.programmeId, pid)).orderBy(asc(programmeSessions.startsAt));
    await owner.db.execute(sql`UPDATE programme_sessions SET starts_at = now() - interval '5 minutes', ends_at = now() + interval '85 minutes' WHERE id = ${session!.id}`);
    const { displayId } = (await startCheckIn(as(staff), { sessionId: session!.id })) as { displayId: string };
    expect(await checkInWithToken(as(amina), displayId, await currentToken(displayId))).toBe("checked-in");
    expect(await checkInWithToken(as(kofi), displayId, await currentToken(displayId))).toBe("not-signed-up");
    expect(await app.db.select().from(sessionAttendance)).toMatchObject([{ personId: amina.personId, status: "attended", minutes: 90 }]);
  });
});
