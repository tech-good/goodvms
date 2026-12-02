import { sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, test } from "vitest";
import type { Caller } from "@/access/roles";
import { toInstant, toLocal } from "@/domain/events";
import { weekdayOf, WEEKDAYS } from "@/domain/recurrence";
import { queueReminders } from "@/data/messaging";
import { createPerson } from "@/data/people";
import { cancelProgramme, createProgramme, type ProgrammeInput } from "@/data/programmes";
import { getPortalProgramme, joinProgramme, leaveProgramme, listPortalProgrammes, myProgrammes, setMyDays, sitemapProgrammes } from "@/data/programmes-portal";
import { redeemLink, signUpVolunteer } from "@/data/volunteers";
import { owner, reset, testKeys } from "./env";
import { META, ORIGIN, app, publishTestNotice, queued, system, tokenOf } from "./helpers";

const keys = testKeys();
const staff: Caller = { kind: "person", personId: crypto.randomUUID(), role: "staff", steppedUpAt: new Date() };
const anonymous: Caller = { kind: "anonymous" };
const as = (caller: Caller) => ({ caller, db: app.db, keys });
const TZ = "Asia/Singapore";
const day = (offset: number) => toLocal(new Date(Date.now() + offset * 86_400_000), TZ).date;

const befriending = (over: Partial<ProgrammeInput> = {}): ProgrammeInput => ({
  title: "Seniors befriender programme",
  description: "Visit and chat with seniors living alone.",
  location: "Bukit Timah Senior Home",
  tags: "Seniors",
  visibility: "public",
  memberLimit: "",
  startDate: day(1),
  startTime: "09:00",
  endTime: "11:00",
  repeat: "weekly",
  interval: 1,
  days: [...WEEKDAYS],
  ends: "count",
  until: "",
  count: 20,
  ...over,
});

async function volunteer(name: string): Promise<Caller> {
  const { id } = await createPerson(as(system), { kind: "volunteer", role: "volunteer", email: `${name.toLowerCase()}@example.org`, fullName: name });
  return { kind: "person", personId: id, role: "volunteer", steppedUpAt: new Date() };
}

beforeEach(async () => {
  await reset();
  await owner.db.execute(sql`UPDATE settings SET time_zone = ${TZ}`);
});
afterAll(() => app.pool.end());

describe("PRG-4, PUB-6, PUB-11, PUB-15: programmes on the portal", () => {
  test("PRG-4, PUB-6, PUB-11: visitors see public programmes and their next sessions; volunteers-only ones need signing in", async () => {
    const open = await createProgramme(as(staff), befriending());
    const members = await createProgramme(as(staff), befriending({ title: "Kitchen crew", visibility: "volunteers" }));
    const amina = await volunteer("Amina");

    const visitor = await listPortalProgrammes(as(anonymous));
    expect(visitor.programmes.map((p) => p.title)).toEqual(["Seniors befriender programme"]);
    expect(visitor.programmes[0]!.next).toHaveLength(3);
    expect(visitor.programmes[0]!.scheduleText).toMatch(/^Every week on Monday, .* and Sunday, 09:00–11:00/);
    expect(JSON.stringify(visitor)).not.toContain("createdBy");
    expect(await getPortalProgramme(as(anonymous), members)).toBeNull();
    expect((await listPortalProgrammes(as(amina))).programmes.map((p) => p.title)).toEqual(["Kitchen crew", "Seniors befriender programme"]);
    expect((await getPortalProgramme(as(amina), open))!.next).toHaveLength(6);

    expect((await sitemapProgrammes({ db: app.db })).map((p) => p.title)).toEqual(["Seniors befriender programme"]);
  });

  test("PUB-15: a cancelled programme keeps its page, marked as ended, and leaves the lists", async () => {
    const id = await createProgramme(as(staff), befriending());
    await cancelProgramme(as(staff), id);
    expect((await listPortalProgrammes(as(anonymous))).programmes).toEqual([]);
    expect(await sitemapProgrammes({ db: app.db })).toEqual([]);
    expect(await getPortalProgramme(as(anonymous), id)).toMatchObject({ status: "cancelled", ended: true, next: [] });
  });
});

describe("SGN-6, SGN-3, PRG-6, PRG-7: volunteers join and leave", () => {
  test("SGN-6, SGN-3, PRG-6: a volunteer joins and leaves, emailed each time; a full programme refuses; team accounts can't join", async () => {
    const id = await createProgramme(as(staff), befriending({ memberLimit: 1 }));
    const amina = await volunteer("Amina");
    const ben = await volunteer("Ben");

    expect(await joinProgramme(as(amina), id, [], ORIGIN)).toEqual({ outcome: "joined", path: expect.stringMatching(/^\/programmes\/.+\/seniors-befriender-programme$/) });
    expect((await joinProgramme(as(amina), id, [], ORIGIN)).outcome).toBe("already");
    expect((await joinProgramme(as(ben), id, [], ORIGIN)).outcome).toBe("full");
    expect(await getPortalProgramme(as(anonymous), id)).toMatchObject({ members: 1, full: true, mine: null });
    expect((await getPortalProgramme(as(amina), id))!.mine).toMatchObject({ days: [] });
    await expect(joinProgramme(as(staff), id, [], ORIGIN)).rejects.toThrow();

    expect(await leaveProgramme(as(amina), id, ORIGIN)).toMatchObject({ left: true });
    expect(await leaveProgramme(as(amina), id, ORIGIN)).toEqual({ left: false });
    expect((await joinProgramme(as(ben), id, [], ORIGIN)).outcome).toBe("joined");
    expect((await queued(keys, amina.kind === "person" ? amina.personId : "")).map((e) => e.template)).toEqual(["programme-joined", "programme-left"]);
  });

  test("SGN-6: a programme with no sessions to come can't be joined", async () => {
    const id = await createProgramme(as(staff), befriending({ startDate: day(-30), repeat: "once" }));
    const amina = await volunteer("Amina");
    expect((await joinProgramme(as(amina), id, [], ORIGIN)).outcome).toBe("ended");
  });

  test("PRG-7, SGN-4, VOL-7: members choose their days; reminders and their next session follow them", async () => {
    const id = await createProgramme(as(staff), befriending());
    // Reminders reach tomorrow's first session, and not the day after's, whatever the time now.
    const hoursAhead = Math.ceil((toInstant(day(1), "09:00", TZ).getTime() - Date.now()) / 3_600_000);
    await owner.db.execute(sql`UPDATE settings SET reminder_hours = ${hoursAhead}`);
    const amina = await volunteer("Amina");
    const ben = await volunteer("Ben");
    // Ben comes every day but the first session's.
    const firstDay = weekdayOf(day(1));
    expect((await joinProgramme(as(amina), id, [], ORIGIN)).outcome).toBe("joined");
    expect((await joinProgramme(as(ben), id, WEEKDAYS.filter((d) => d !== firstDay), ORIGIN)).outcome).toBe("joined");
    expect((await getPortalProgramme(as(ben), id))!.mine!.days).toHaveLength(6);

    await queueReminders(app.db, keys, ORIGIN);
    await queueReminders(app.db, keys, ORIGIN);
    const reminders = async (c: Caller) => (await queued(keys, c.kind === "person" ? c.personId : "")).filter((e) => e.template === "session-reminder");
    expect(await reminders(amina)).toHaveLength(1);
    expect(await reminders(ben)).toEqual([]);
    expect((await reminders(amina))[0]!.payload).toMatchObject({ programme: "Seniors befriender programme", place: "Bukit Timah Senior Home" });

    const [mine] = await myProgrammes(as(ben));
    expect(weekdayOf(mine!.next!.occurrence)).not.toBe(firstDay);
    expect((await myProgrammes(as(amina)))[0]!.next!.occurrence).toBe(day(1));

    expect(await setMyDays(as(ben), id, [firstDay])).toBe("saved");
    expect((await getPortalProgramme(as(ben), id))!.mine!.days).toEqual([firstDay]);
    expect(await setMyDays(as(ben), id, [])).toBe("no-days");
    expect(await setMyDays(as(ben), id, [...WEEKDAYS])).toBe("saved");
    expect((await getPortalProgramme(as(ben), id))!.mine!.days).toEqual([]);
  });
});

describe("PUB-4: joining after signing up", () => {
  test("PUB-4: the programme a visitor started joining travels with their confirmation link", async () => {
    const id = await createProgramme(as(staff), befriending());
    await publishTestNotice(keys);
    await signUpVolunteer({ db: app.db, keys, origin: ORIGIN }, { email: "new@example.org", profile: { fullName: "New Person" }, noticeVersion: 1, olderThanConsentAge: true, intentProgrammeId: id });
    const [mail] = await queued(keys);
    expect(await redeemLink({ db: app.db, keys }, tokenOf(mail!.payload.link), META)).toMatchObject({ intentRoleId: null, intentProgrammeId: id });
  });
});
