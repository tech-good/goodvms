import { and, asc, desc, eq, gt, inArray, lte, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { requirePermission } from "@/access/policies";
import { ForbiddenError, type Caller } from "@/access/roles";
import { describeTime, eventPath, isValidTimeZone, toInstant, toLocal } from "@/domain/events";
import { appendAudit } from "./audit";
import { resolve, resolveDb, type DataContext } from "./context";
import type { Tx } from "./db";
import { queueEmail } from "./outbox";
import { eventRoles, events, eventSignups, settings } from "./schema";

// Events (EVT), their roles, the public portal's view of them (PUB) and
// signing up (SGN-1). Events hold no personal data; sign-ups link to people
// only by their random IDs.

export const PAGE_SIZE = 20; // ACC-5: at most 100

/** A sign-up holds a place unless it was cancelled, early or late. */
export const HOLDS_PLACE = ["signed-up", "attended", "no-show"] as const;
const tagList = z
  .string()
  .max(500)
  .default("")
  .transform((s) => [...new Set(s.split(",").map((t) => t.trim()).filter(Boolean))].slice(0, 10))
  .pipe(z.array(z.string().max(40)));

export const eventInput = z
  .object({
    title: z.string().trim().min(1, "Enter a title.").max(150),
    description: z.string().trim().min(1, "Describe the event.").max(10_000),
    summary: z.string().trim().max(300).optional().default(""),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date."),
    startTime: z.string().regex(/^\d{2}:\d{2}$/, "Choose a start time."),
    endTime: z.string().regex(/^\d{2}:\d{2}$/, "Choose an end time."),
    location: z.string().trim().min(1, "Say where it is.").max(300),
    tags: tagList,
    visibility: z.enum(["public", "volunteers"]),
    /** ENG-2: on unless staff turn it off. */
    thankYous: z.enum(["send", "off"]).optional().default("send"),
  })
  .refine((v) => v.endTime > v.startTime, { path: ["endTime"], message: "End after the start, on the same day." });

export type EventInput = z.input<typeof eventInput>;

export const roleInput = z.object({
  name: z.string().trim().min(1, "Name the role.").max(100),
  description: z.string().trim().max(1000).optional().default(""),
  capacity: z.coerce.number().int("Enter a whole number.").min(1, "At least 1.").max(10_000),
  skills: z.preprocess((v) => (typeof v === "string" ? [v] : v), z.array(z.string().max(40)).max(20).optional().default([])),
});

export type EventRow = typeof events.$inferSelect;

export type RoleView = {
  id: string;
  name: string;
  description: string;
  capacity: number;
  skills: string[];
  taken: number;
  free: number;
};

async function orgTimeZone(tx: Pick<Tx, "select">) {
  const [row] = await tx.select({ tz: settings.timeZone }).from(settings).where(eq(settings.id, 1));
  return row && isValidTimeZone(row.tz) ? row.tz : "UTC";
}

async function rolesOf(tx: Pick<Tx, "select">, eventIds: string[]): Promise<Map<string, RoleView[]>> {
  const out = new Map<string, RoleView[]>();
  if (!eventIds.length) return out;
  const rows = await tx
    .select({
      role: eventRoles,
      // Columns spelt out in full: inside a subquery an unqualified "id"
      // would be the sign-up's own.
      taken: sql<number>`(SELECT count(*)::int FROM event_signups s WHERE s.role_id = event_roles.id AND s.status IN ('signed-up', 'attended', 'no-show'))`,
    })
    .from(eventRoles)
    .where(inArray(eventRoles.eventId, eventIds))
    .orderBy(asc(eventRoles.position), asc(eventRoles.createdAt));
  for (const { role, taken } of rows) {
    const list = out.get(role.eventId) ?? [];
    list.push({ id: role.id, name: role.name, description: role.description, capacity: role.capacity, skills: role.skills, taken, free: Math.max(0, role.capacity - taken) });
    out.set(role.eventId, list);
  }
  return out;
}

// ---- staff (EVT-1, EVT-2, EVT-4) -------------------------------------------

export async function createEvent(ctx: DataContext, input: EventInput): Promise<string> {
  requirePermission(ctx.caller, "events.manage");
  const v = eventInput.parse(input);
  const db = resolveDb(ctx);
  return db.transaction(async (tx) => {
    const timeZone = await orgTimeZone(tx);
    const [row] = await tx
      .insert(events)
      .values({
        title: v.title,
        description: v.description,
        summary: v.summary || null,
        startsAt: toInstant(v.date, v.startTime, timeZone),
        endsAt: toInstant(v.date, v.endTime, timeZone),
        timeZone,
        location: v.location,
        tags: v.tags,
        visibility: v.visibility,
        thankYous: v.thankYous === "send",
        createdBy: ctx.caller.kind === "person" ? ctx.caller.personId : null,
      })
      .returning({ id: events.id });
    await appendAudit(tx, ctx.caller, "event.create", "event", row!.id);
    return row!.id;
  });
}

/** Signed-up volunteers hear about changes to the date, times or place (EVT-4). */
export async function updateEvent(ctx: DataContext, id: string, input: EventInput, origin: string): Promise<"saved" | "cancelled" | "not-found"> {
  requirePermission(ctx.caller, "events.manage");
  const v = eventInput.parse(input);
  const { db, keys } = resolve(ctx);
  return db.transaction(async (tx) => {
    const [event] = await tx.select().from(events).where(eq(events.id, id)).for("update");
    if (!event) return "not-found";
    if (event.status === "cancelled") return "cancelled";
    const startsAt = toInstant(v.date, v.startTime, event.timeZone);
    const endsAt = toInstant(v.date, v.endTime, event.timeZone);
    const moved = startsAt.getTime() !== event.startsAt.getTime() || endsAt.getTime() !== event.endsAt.getTime() || v.location !== event.location;
    const [updated] = await tx
      .update(events)
      .set({ title: v.title, description: v.description, summary: v.summary || null, startsAt, endsAt, location: v.location, tags: v.tags, visibility: v.visibility, thankYous: v.thankYous === "send", updatedAt: new Date() })
      .where(eq(events.id, id))
      .returning();
    if (moved) {
      await notifySignedUp(tx, keys, updated!, "event-changed", origin);
      // A moved event gets a fresh reminder before its new time (SGN-4).
      await tx.update(eventSignups).set({ remindedAt: null }).where(eq(eventSignups.eventId, id));
    }
    await appendAudit(tx, ctx.caller, moved ? "event.move" : "event.update", "event", id);
    return "saved";
  });
}

export async function cancelEvent(ctx: DataContext, id: string, origin: string): Promise<boolean> {
  requirePermission(ctx.caller, "events.manage");
  const { db, keys } = resolve(ctx);
  return db.transaction(async (tx) => {
    const [event] = await tx
      .update(events)
      .set({ status: "cancelled", cancelledAt: new Date(), updatedAt: new Date() })
      .where(and(eq(events.id, id), eq(events.status, "scheduled")))
      .returning();
    if (!event) return false;
    await notifySignedUp(tx, keys, event, "event-cancelled", origin);
    await appendAudit(tx, ctx.caller, "event.cancel", "event", id);
    return true;
  });
}

async function notifySignedUp(tx: Tx, keys: Parameters<typeof queueEmail>[1], event: EventRow, template: "event-changed" | "event-cancelled", origin: string) {
  const people = await tx
    .select({ personId: eventSignups.personId })
    .from(eventSignups)
    .where(and(eq(eventSignups.eventId, event.id), eq(eventSignups.status, "signed-up")));
  for (const { personId } of people) {
    if (!personId) continue;
    await queueEmail(tx, keys, personId, template, {
      event: event.title,
      when: describeTime(event.startsAt, event.endsAt, event.timeZone),
      place: event.location,
      link: origin + eventPath(event),
    });
  }
}

export async function addRole(ctx: DataContext, eventId: string, input: z.input<typeof roleInput>) {
  requirePermission(ctx.caller, "events.manage");
  const v = roleInput.parse(input);
  const db = resolveDb(ctx);
  await db.transaction(async (tx) => {
    const [event] = await tx.select({ id: events.id }).from(events).where(eq(events.id, eventId));
    if (!event) throw new ForbiddenError("That event no longer exists.");
    const [last] = await tx.select({ p: sql<number>`coalesce(max(${eventRoles.position}), -1)::int` }).from(eventRoles).where(eq(eventRoles.eventId, eventId));
    const [role] = await tx.insert(eventRoles).values({ eventId, ...v, position: (last?.p ?? -1) + 1 }).returning({ id: eventRoles.id });
    await appendAudit(tx, ctx.caller, "event.role.add", "event-role", role!.id);
  });
}

export type RoleChange = "saved" | "below-taken" | "has-signups" | "not-found";

/** A role's capacity can't drop below the places already taken. */
export async function updateRole(ctx: DataContext, roleId: string, input: z.input<typeof roleInput>): Promise<RoleChange> {
  requirePermission(ctx.caller, "events.manage");
  const v = roleInput.parse(input);
  const db = resolveDb(ctx);
  return db.transaction(async (tx) => {
    const [role] = await tx.select().from(eventRoles).where(eq(eventRoles.id, roleId)).for("update");
    if (!role) return "not-found";
    const [taken] = await tx.select({ n: sql<number>`count(*)::int` }).from(eventSignups).where(and(eq(eventSignups.roleId, roleId), inArray(eventSignups.status, HOLDS_PLACE)));
    if (v.capacity < (taken?.n ?? 0)) return "below-taken";
    await tx.update(eventRoles).set(v).where(eq(eventRoles.id, roleId));
    await appendAudit(tx, ctx.caller, "event.role.update", "event-role", roleId);
    return "saved";
  });
}

/** Only a role nobody has signed up for can be removed. */
export async function removeRole(ctx: DataContext, roleId: string): Promise<RoleChange> {
  requirePermission(ctx.caller, "events.manage");
  const db = resolveDb(ctx);
  return db.transaction(async (tx) => {
    const [role] = await tx.select().from(eventRoles).where(eq(eventRoles.id, roleId)).for("update");
    if (!role) return "not-found";
    const [taken] = await tx.select({ n: sql<number>`count(*)::int` }).from(eventSignups).where(eq(eventSignups.roleId, roleId));
    if ((taken?.n ?? 0) > 0) return "has-signups";
    await tx.delete(eventRoles).where(eq(eventRoles.id, roleId));
    await appendAudit(tx, ctx.caller, "event.role.remove", "event-role", roleId);
    return "saved";
  });
}

export type TeamEvent = EventRow & { roles: RoleView[]; local: { date: string; startTime: string; endTime: string } };

function withLocal(event: EventRow, roles: RoleView[]): TeamEvent {
  const start = toLocal(event.startsAt, event.timeZone);
  const end = toLocal(event.endsAt, event.timeZone);
  return { ...event, roles, local: { date: start.date, startTime: start.time, endTime: end.time } };
}

export async function listTeamEvents(ctx: DataContext, options: { past?: boolean; page?: number } = {}) {
  requirePermission(ctx.caller, "events.read");
  const db = resolveDb(ctx);
  const page = Math.max(1, options.page ?? 1);
  const now = new Date();
  const rows = await db
    .select()
    .from(events)
    .where(options.past ? lte(events.endsAt, now) : gt(events.endsAt, now))
    .orderBy(options.past ? desc(events.startsAt) : asc(events.startsAt))
    .limit(PAGE_SIZE + 1)
    .offset((page - 1) * PAGE_SIZE);
  const roles = await rolesOf(db, rows.map((e) => e.id));
  return { events: rows.slice(0, PAGE_SIZE).map((e) => withLocal(e, roles.get(e.id) ?? [])), hasMore: rows.length > PAGE_SIZE, page };
}

export async function getTeamEvent(ctx: DataContext, id: string): Promise<TeamEvent | null> {
  requirePermission(ctx.caller, "events.read");
  const db = resolveDb(ctx);
  const [event] = await db.select().from(events).where(eq(events.id, id));
  if (!event) return null;
  return withLocal(event, (await rolesOf(db, [id])).get(id) ?? []);
}

// ---- the public portal (PUB-1 to PUB-6, EVT-3) ---------------------------

/** Volunteers-only events are shown to signed-in people only (PUB-6). */
function canSee(caller: Caller, event: Pick<EventRow, "visibility">) {
  return event.visibility === "public" || caller.kind === "person";
}

export type PortalEvent = Omit<EventRow, "createdBy"> & {
  roles: RoleView[];
  ended: boolean;
  /** The role the caller is signed up for, if they're a volunteer who is. */
  myRoleId: string | null;
};

export type PortalFilter = { from?: string; to?: string; tag?: string; page?: number };

/** Upcoming, scheduled events the caller may see, filtered by date and tag (PUB-2). */
export async function listPortalEvents(ctx: Pick<DataContext, "caller" | "db">, filter: PortalFilter = {}) {
  const db = resolveDb(ctx);
  const page = Math.max(1, Math.min(filter.page ?? 1, 500));
  const timeZone = await orgTimeZone(db);
  const conditions = [eq(events.status, "scheduled"), gt(events.endsAt, new Date())];
  if (ctx.caller.kind !== "person") conditions.push(eq(events.visibility, "public"));
  if (filter.from && /^\d{4}-\d{2}-\d{2}$/.test(filter.from)) conditions.push(gt(events.endsAt, toInstant(filter.from, "00:00", timeZone)));
  if (filter.to && /^\d{4}-\d{2}-\d{2}$/.test(filter.to)) conditions.push(lte(events.startsAt, toInstant(filter.to, "23:59", timeZone)));
  if (filter.tag) conditions.push(sql`${filter.tag} = ANY(${events.tags})`);
  const rows = await db
    .select()
    .from(events)
    .where(and(...conditions))
    .orderBy(asc(events.startsAt))
    .limit(PAGE_SIZE + 1)
    .offset((page - 1) * PAGE_SIZE);
  const roles = await rolesOf(db, rows.map((e) => e.id));
  return {
    events: rows.slice(0, PAGE_SIZE).map((e) => toPortal(e, roles.get(e.id) ?? [], null)),
    hasMore: rows.length > PAGE_SIZE,
    page,
  };
}

function toPortal(event: EventRow, roles: RoleView[], myRoleId: string | null): PortalEvent {
  const { createdBy: _hidden, ...rest } = event;
  void _hidden;
  return { ...rest, roles, ended: event.endsAt <= new Date(), myRoleId };
}

/** One event's page, if the caller may see it. Ended and cancelled events keep their pages (PUB-15). */
export async function getPortalEvent(ctx: Pick<DataContext, "caller" | "db">, id: string): Promise<PortalEvent | null> {
  if (!z.uuid().safeParse(id).success) return null;
  const db = resolveDb(ctx);
  const [event] = await db.select().from(events).where(eq(events.id, id));
  if (!event || !canSee(ctx.caller, event)) return null;
  let mine: string | null = null;
  if (ctx.caller.kind === "person" && ctx.caller.role === "volunteer") {
    const [row] = await db
      .select({ roleId: eventSignups.roleId })
      .from(eventSignups)
      .where(and(eq(eventSignups.eventId, id), eq(eventSignups.personId, ctx.caller.personId), inArray(eventSignups.status, HOLDS_PLACE)));
    mine = row?.roleId ?? null;
  }
  return toPortal(event, (await rolesOf(db, [id])).get(id) ?? [], mine);
}

/** The tags of upcoming events the caller may see, for the filter. */
export async function portalTags(ctx: Pick<DataContext, "caller" | "db">): Promise<string[]> {
  const db = resolveDb(ctx);
  const rows = await db
    .selectDistinct({ tag: sql<string>`unnest(${events.tags})` })
    .from(events)
    .where(and(eq(events.status, "scheduled"), gt(events.endsAt, new Date()), ...(ctx.caller.kind === "person" ? [] : [eq(events.visibility, "public")])));
  return rows.map((r) => r.tag).sort((a, b) => a.localeCompare(b));
}

/** PUB-11: public, scheduled, upcoming events. Ended and volunteers-only ones are left out. */
export async function sitemapEvents(ctx: Pick<DataContext, "db"> = {}) {
  const db = resolveDb(ctx);
  return db
    .select({ id: events.id, title: events.title, updatedAt: events.updatedAt })
    .from(events)
    .where(and(eq(events.status, "scheduled"), eq(events.visibility, "public"), gt(events.endsAt, new Date())))
    .orderBy(asc(events.startsAt))
    .limit(5000);
}

/** The event a role belongs to, for the sign-in page's "you're signing up for" line. */
export async function roleSummary(ctx: Pick<DataContext, "caller" | "db">, roleId: string) {
  if (!z.uuid().safeParse(roleId).success) return null;
  const db = resolveDb(ctx);
  const [row] = await db
    .select({ role: eventRoles.name, event: events })
    .from(eventRoles)
    .innerJoin(events, eq(events.id, eventRoles.eventId))
    .where(eq(eventRoles.id, roleId));
  if (!row || !canSee(ctx.caller, row.event)) return null;
  return { role: row.role, eventTitle: row.event.title, path: eventPath(row.event) };
}

// ---- signing up (SGN-1, SGN-3) ---------------------------------------------

export type SignUpOutcome = "signed-up" | "full" | "already" | "closed" | "not-found";

/**
 * A volunteer takes a place in a role. The role's row is locked while
 * places are counted, so two people can't take the last one.
 */
export async function signUpForRole(ctx: DataContext, roleId: string, origin: string): Promise<{ outcome: SignUpOutcome; path?: string }> {
  if (ctx.caller.kind !== "person" || ctx.caller.role !== "volunteer") throw new ForbiddenError();
  const personId = ctx.caller.personId;
  if (!z.uuid().safeParse(roleId).success) return { outcome: "not-found" };
  const { db, keys } = resolve(ctx);
  return db.transaction(async (tx) => {
    const [role] = await tx.select().from(eventRoles).where(eq(eventRoles.id, roleId)).for("update");
    if (!role) return { outcome: "not-found" as const };
    const [event] = await tx.select().from(events).where(eq(events.id, role.eventId));
    if (!event) return { outcome: "not-found" as const };
    const path = eventPath(event);
    if (event.status !== "scheduled" || event.startsAt <= new Date()) return { outcome: "closed" as const, path };

    const [existing] = await tx
      .select({ id: eventSignups.id })
      .from(eventSignups)
      .where(and(eq(eventSignups.eventId, event.id), eq(eventSignups.personId, personId), ne(eventSignups.status, "cancelled")));
    if (existing) return { outcome: "already" as const, path };

    const [taken] = await tx.select({ n: sql<number>`count(*)::int` }).from(eventSignups).where(and(eq(eventSignups.roleId, roleId), inArray(eventSignups.status, HOLDS_PLACE)));
    if ((taken?.n ?? 0) >= role.capacity) return { outcome: "full" as const, path };

    await tx.insert(eventSignups).values({ eventId: event.id, roleId, personId });
    await queueEmail(tx, keys, personId, "signup-confirmed", {
      event: event.title,
      role: role.name,
      when: describeTime(event.startsAt, event.endsAt, event.timeZone),
      place: event.location,
      link: origin + path,
    });
    await appendAudit(tx, personId, "event.sign-up", "event", event.id);
    return { outcome: "signed-up" as const, path };
  });
}
