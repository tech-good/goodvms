import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, test } from "vitest";
import type { Caller } from "@/access/roles";
import {
  addRole,
  cancelEvent,
  createEvent,
  getPortalEvent,
  getTeamEvent,
  listPortalEvents,
  portalTags,
  removeRole,
  signUpForRole,
  sitemapEvents,
  updateEvent,
  updateRole,
  type EventInput,
} from "@/data/events";
import { createPerson } from "@/data/people";
import { eventSignups, events } from "@/data/schema";
import { redeemLink, signUpVolunteer } from "@/data/volunteers";
import { owner, reset, testKeys } from "./env";
import { META, ORIGIN, app, publishTestNotice, queued, system, tokenOf } from "./helpers";

const keys = testKeys();
const staff: Caller = { kind: "person", personId: crypto.randomUUID(), role: "staff", steppedUpAt: new Date() };
const viewer: Caller = { kind: "person", personId: crypto.randomUUID(), role: "viewer", steppedUpAt: new Date() };
const anonymous: Caller = { kind: "anonymous" };
const as = (caller: Caller) => ({ caller, db: app.db, keys });

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const food: EventInput = {
  title: "Saturday food distribution",
  description: "Pack and hand out groceries to families at the harbour hall.",
  date: day(10),
  startTime: "09:00",
  endTime: "12:00",
  location: "Harbour Hall, 3 Quay Road",
  tags: "Food, Weekend",
  visibility: "public",
};

async function volunteer(name: string): Promise<Caller> {
  const { id } = await createPerson(as(system), { kind: "volunteer", role: "volunteer", email: `${name}@example.org`, fullName: name });
  return { kind: "person", personId: id, role: "volunteer", steppedUpAt: new Date() };
}

async function eventWithRole(input: EventInput = food, capacity = 2) {
  const id = await createEvent(as(staff), input);
  await addRole(as(staff), id, { name: "Packer", description: "Pack bags", capacity });
  const event = await getTeamEvent(as(staff), id);
  return { id, roleId: event!.roles[0]!.id };
}

beforeEach(async () => {
  await reset();
  await owner.db.execute(sql`UPDATE settings SET time_zone = 'Asia/Singapore'`);
});
afterAll(() => app.pool.end());

describe("EVT-1, EVT-2: staff create events with roles", () => {
  test("EVT-1, BRD-4: times are entered in the organisation's time zone", async () => {
    const id = await createEvent(as(staff), { ...food, date: "2026-11-07" });
    const [row] = await app.db.select().from(events).where(eq(events.id, id));
    expect(row!.startsAt.toISOString()).toBe("2026-11-07T01:00:00.000Z");
    expect(row!.timeZone).toBe("Asia/Singapore");
    expect((await getTeamEvent(as(viewer), id))!.local).toEqual({ date: "2026-11-07", startTime: "09:00", endTime: "12:00" });
  });

  test("EVT-1: an event ends after it starts, on the same day", async () => {
    await expect(createEvent(as(staff), { ...food, endTime: "08:00" })).rejects.toThrow(/End after the start/);
  });

  test("ACC-2: viewers and volunteers can't create events", async () => {
    await expect(createEvent(as(viewer), food)).rejects.toThrow("permission");
    await expect(createEvent(as(await volunteer("vera")), food)).rejects.toThrow("permission");
  });

  test("EVT-2: a role's capacity can't drop below the places taken; a taken role can't be removed", async () => {
    const { id, roleId } = await eventWithRole();
    await signUpForRole(as(await volunteer("amina")), roleId, ORIGIN);
    await signUpForRole(as(await volunteer("kofi")), roleId, ORIGIN);
    expect(await updateRole(as(staff), roleId, { name: "Packer", capacity: 1 })).toBe("below-taken");
    expect(await updateRole(as(staff), roleId, { name: "Packer", capacity: 5 })).toBe("saved");
    expect(await removeRole(as(staff), roleId)).toBe("has-signups");
    expect((await getTeamEvent(as(staff), id))!.roles[0]).toMatchObject({ capacity: 5, taken: 2, free: 3 });
  });
});

describe("EVT-3, PUB-1, PUB-2, PUB-6, PUB-15: the portal", () => {
  test("EVT-3, PUB-6: visitors see public events with free places; volunteers-only events need a sign-in", async () => {
    const pub = await eventWithRole();
    const internal = await eventWithRole({ ...food, title: "Volunteer briefing", visibility: "volunteers" });
    const v = await volunteer("amina");
    expect((await listPortalEvents({ caller: anonymous, db: app.db })).events.map((e) => e.id)).toEqual([pub.id]);
    expect(await getPortalEvent({ caller: anonymous, db: app.db }, internal.id)).toBeNull();
    expect((await listPortalEvents({ caller: v, db: app.db })).events.map((e) => e.id).sort()).toEqual([pub.id, internal.id].sort());
    expect((await getPortalEvent({ caller: anonymous, db: app.db }, pub.id))!.roles).toMatchObject([{ name: "Packer", free: 2 }]);
  });

  test("PUB-6: the portal's event data holds no personal data", async () => {
    const { id } = await eventWithRole();
    const event = await getPortalEvent({ caller: anonymous, db: app.db }, id);
    expect(event).not.toHaveProperty("createdBy");
    expect(JSON.stringify(event)).not.toContain(staff.kind === "person" ? staff.personId : "x");
  });

  test("PUB-2: the list filters by tag and date", async () => {
    const soon = await createEvent(as(staff), { ...food, date: day(3), tags: "Food" });
    const later = await createEvent(as(staff), { ...food, date: day(20), tags: "Beach, Outdoors" });
    const ids = async (f: Parameters<typeof listPortalEvents>[1]) => (await listPortalEvents({ caller: anonymous, db: app.db }, f)).events.map((e) => e.id);
    expect(await ids({ tag: "Beach" })).toEqual([later]);
    expect(await ids({ to: day(5) })).toEqual([soon]);
    expect(await ids({ from: day(15) })).toEqual([later]);
    expect(await portalTags({ caller: anonymous, db: app.db })).toEqual(["Beach", "Food", "Outdoors"]);
  });

  test("PUB-15, PUB-11: ended and cancelled events keep their pages but leave the list and sitemap", async () => {
    const ended = await createEvent(as(staff), { ...food, title: "Last week's drive", date: day(-7) });
    const { id: cancelled } = await eventWithRole();
    await cancelEvent(as(staff), cancelled, ORIGIN);
    const upcoming = await createEvent(as(staff), { ...food, title: "Next drive" });
    await createEvent(as(staff), { ...food, title: "Briefing", visibility: "volunteers" });

    expect((await getPortalEvent({ caller: anonymous, db: app.db }, ended))).toMatchObject({ ended: true });
    expect((await getPortalEvent({ caller: anonymous, db: app.db }, cancelled))).toMatchObject({ status: "cancelled" });
    expect((await listPortalEvents({ caller: anonymous, db: app.db })).events.map((e) => e.id)).toEqual([upcoming]);
    expect((await sitemapEvents({ db: app.db })).map((e) => e.id)).toEqual([upcoming]);
  });

  test("ACC-6: malformed IDs simply aren't found", async () => {
    expect(await getPortalEvent({ caller: anonymous, db: app.db }, "1 OR 1=1")).toBeNull();
  });
});

describe("SGN-1, SGN-3: signing up", () => {
  test("SGN-1, SGN-3: a volunteer takes a place and gets a confirmation", async () => {
    const { id, roleId } = await eventWithRole();
    const amina = await volunteer("amina");
    expect(await signUpForRole(as(amina), roleId, ORIGIN)).toMatchObject({ outcome: "signed-up", path: expect.stringMatching(/^\/events\/.+\/saturday-food-distribution$/) });
    const [mail] = await queued(keys, (amina as { personId: string }).personId);
    expect(mail).toMatchObject({ template: "signup-confirmed", payload: { event: "Saturday food distribution", role: "Packer", place: "Harbour Hall, 3 Quay Road" } });
    expect(String(mail!.payload.when)).toMatch(/09:00–12:00 \(Asia\/Singapore\)$/);
    expect((await getPortalEvent({ caller: amina, db: app.db }, id))!.myRoleId).toBe(roleId);
  });

  test("SGN-1: a full role refuses sign-ups, and a volunteer takes one role per event", async () => {
    const { id, roleId } = await eventWithRole(food, 1);
    await addRole(as(staff), id, { name: "Driver", capacity: 3 });
    const driver = (await getTeamEvent(as(staff), id))!.roles[1]!.id;
    const amina = await volunteer("amina");
    expect((await signUpForRole(as(amina), roleId, ORIGIN)).outcome).toBe("signed-up");
    expect((await signUpForRole(as(await volunteer("kofi")), roleId, ORIGIN)).outcome).toBe("full");
    expect((await signUpForRole(as(amina), driver, ORIGIN)).outcome).toBe("already");
  });

  test("SGN-1: two people can't take the last place at once", async () => {
    const { roleId } = await eventWithRole(food, 1);
    const people = await Promise.all(["a", "b", "c", "d"].map(volunteer));
    const outcomes = await Promise.all(people.map((p) => signUpForRole(as(p), roleId, ORIGIN)));
    expect(outcomes.filter((o) => o.outcome === "signed-up")).toHaveLength(1);
    expect(await app.db.select().from(eventSignups)).toHaveLength(1);
  });

  test("SGN-1: sign-up closes when the event starts or is cancelled; team members can't sign up", async () => {
    const started = await eventWithRole({ ...food, date: day(0), startTime: "00:00", endTime: "23:59" });
    const cancelled = await eventWithRole();
    await cancelEvent(as(staff), cancelled.id, ORIGIN);
    const amina = await volunteer("amina");
    expect((await signUpForRole(as(amina), started.roleId, ORIGIN)).outcome).toBe("closed");
    expect((await signUpForRole(as(amina), cancelled.roleId, ORIGIN)).outcome).toBe("closed");
    await expect(signUpForRole(as(staff), started.roleId, ORIGIN)).rejects.toThrow("permission");
  });
});

describe("EVT-4: telling volunteers about changes", () => {
  test("EVT-4: moving an event emails those signed up; changing its words doesn't", async () => {
    const { id, roleId } = await eventWithRole();
    const amina = await volunteer("amina");
    await signUpForRole(as(amina), roleId, ORIGIN);
    await updateEvent(as(staff), id, { ...food, description: "New words." }, ORIGIN);
    expect((await queued(keys)).filter((m) => m.template === "event-changed")).toHaveLength(0);
    await updateEvent(as(staff), id, { ...food, startTime: "10:00" }, ORIGIN);
    const changed = (await queued(keys)).filter((m) => m.template === "event-changed");
    expect(changed).toHaveLength(1);
    expect(String(changed[0]!.payload.when)).toContain("10:00–12:00");
  });

  test("EVT-4: cancelling emails those signed up, once", async () => {
    const { id, roleId } = await eventWithRole();
    await signUpForRole(as(await volunteer("amina")), roleId, ORIGIN);
    expect(await cancelEvent(as(staff), id, ORIGIN)).toBe(true);
    expect(await cancelEvent(as(staff), id, ORIGIN)).toBe(false);
    expect((await queued(keys)).filter((m) => m.template === "event-cancelled")).toHaveLength(1);
    expect(await updateEvent(as(staff), id, food, ORIGIN)).toBe("cancelled");
  });
});

describe("PUB-4: a visitor's sign-up survives creating an account", () => {
  test("PUB-4: the role travels with the confirmation link", async () => {
    await publishTestNotice(keys);
    const { roleId } = await eventWithRole();
    await signUpVolunteer({ db: app.db, keys, origin: ORIGIN }, { email: "new@example.org", profile: { fullName: "New Person" }, noticeVersion: 1, olderThanConsentAge: true, intentRoleId: roleId });
    const [mail] = await queued(keys);
    expect(await redeemLink({ db: app.db, keys }, tokenOf(mail!.payload.link), META)).toMatchObject({ intentRoleId: roleId });
  });
});
