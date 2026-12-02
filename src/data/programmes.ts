import { and, asc, desc, eq, gt, gte, inArray, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { requirePermission } from "@/access/policies";
import { slugify, toInstant, toLocal, describeTime, isValidTimeZone } from "@/domain/events";
import { addDays, describeSchedule, occurrences, parseRRule, toRRule, WEEKDAYS, weekdayOf, weekdayOrdinal, type Schedule, type Weekday } from "@/domain/recurrence";
import { appendAudit } from "./audit";
import { resolve, resolveDb, type DataContext } from "./context";
import type { Tx } from "./db";
import { queueEmail } from "./outbox";
import { programmeMembers, programmes, programmeSessions, sessionAttendance, settings } from "./schema";

// Programmes (PRG): recurring or one-time, with sessions generated from
// their schedule (src/domain/recurrence.ts) some months ahead. Staff manage
// them with the same permissions as events. Programmes and sessions hold
// no personal data; members and attendance link to people by random IDs.

/** PRG-2: sessions are generated this far ahead (plan 5.5, assumed). */
export const HORIZON_DAYS = 366;
export const PAGE_SIZE = 20; // ACC-5

const tagList = z
  .string()
  .max(500)
  .default("")
  .transform((s) => [...new Set(s.split(",").map((t) => t.trim()).filter(Boolean))].slice(0, 10))
  .pipe(z.array(z.string().max(40)));

const date = (message: string) => z.string().regex(/^\d{4}-\d{2}-\d{2}$/, message);
const time = (message: string) => z.string().regex(/^\d{2}:\d{2}$/, message);
const dayList = z.preprocess((v) => (v === undefined || v === null || v === "" ? [] : typeof v === "string" ? [v] : v), z.array(z.enum(WEEKDAYS)).max(7));

export const REPEATS = ["once", "daily", "weekly", "monthly-date", "monthly-weekday", "monthly-last-weekday"] as const;

export const programmeInput = z
  .object({
    title: z.string().trim().min(1, "Enter a title.").max(150),
    description: z.string().trim().min(1, "Describe the programme.").max(10_000),
    summary: z.string().trim().max(300).optional().default(""),
    location: z.string().trim().min(1, "Say where it is.").max(300),
    tags: tagList,
    visibility: z.enum(["public", "volunteers"]),
    /** ENG-2: on unless staff turn it off. */
    thankYous: z.enum(["send", "off"]).optional().default("send"),
    memberLimit: z.preprocess((v) => (v === "" || v === undefined || v === null ? null : v), z.coerce.number().int("Enter a whole number.").min(1, "At least 1.").max(10_000).nullable()),
    startDate: date("Choose the first session's date."),
    startTime: time("Choose a start time."),
    endTime: time("Choose an end time."),
    repeat: z.enum(REPEATS),
    interval: z.coerce.number().int().min(1).max(12).default(1),
    days: dayList,
    ends: z.enum(["until", "count"]).default("until"),
    until: z.string().optional().default(""),
    count: z.preprocess((v) => (v === "" || v === undefined ? undefined : v), z.coerce.number().int("Enter a whole number.").min(1, "At least 1.").max(500, "At most 500.").optional()),
  })
  .superRefine((v, ctx) => {
    if (v.endTime <= v.startTime) ctx.addIssue({ code: "custom", path: ["endTime"], message: "End after the start, on the same day." });
    if (v.repeat === "once") return;
    if (v.repeat === "weekly" && !v.days.length) ctx.addIssue({ code: "custom", path: ["days"], message: "Choose at least one day." });
    if (v.repeat === "monthly-last-weekday" && /^\d{4}-\d{2}-\d{2}$/.test(v.startDate) && !weekdayOrdinal(v.startDate).last)
      ctx.addIssue({ code: "custom", path: ["startDate"], message: "For the last weekday of each month, start on the last such day of a month." });
    if (v.ends === "until") {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v.until)) ctx.addIssue({ code: "custom", path: ["until"], message: "Choose the last date." });
      else if (v.until < v.startDate) ctx.addIssue({ code: "custom", path: ["until"], message: "End on or after the first session." });
    } else if (!v.count) ctx.addIssue({ code: "custom", path: ["count"], message: "Enter the number of sessions." });
  });

export type ProgrammeInput = z.input<typeof programmeInput>;
export type ProgrammeRow = typeof programmes.$inferSelect;
export type SessionRow = typeof programmeSessions.$inferSelect;

/** The schedule a form describes. */
export function scheduleOf(v: z.infer<typeof programmeInput>): Schedule {
  const end = v.ends === "until" ? { until: v.until } : { count: v.count! };
  switch (v.repeat) {
    case "once":
      return { repeat: "once" };
    case "daily":
      return { repeat: "daily", interval: v.interval, end };
    case "weekly":
      return { repeat: "weekly", interval: v.interval, days: v.days as Weekday[], end };
    case "monthly-date":
      return { repeat: "monthly-date", interval: v.interval, end };
    case "monthly-weekday":
      return { repeat: "monthly-weekday", interval: v.interval, last: false, end };
    case "monthly-last-weekday":
      return { repeat: "monthly-weekday", interval: v.interval, last: true, end };
  }
}

/** The programme's schedule, as stored. */
export function scheduleOfRow(p: Pick<ProgrammeRow, "rrule" | "startDate">): Schedule {
  return parseRRule(p.rrule, p.startDate);
}

/**
 * The first session's date: for a weekly schedule, the first chosen day on
 * or after the date staff gave, so the rule's start (DTSTART) is itself a
 * session, as RFC 5545 expects.
 */
export function firstSession(schedule: Schedule, from: string): string {
  if (schedule.repeat !== "weekly") return from;
  let d = from;
  while (!schedule.days.includes(weekdayOf(d))) d = addDays(d, 1);
  return d;
}

export function programmePath(p: { id: string; title: string }): string {
  return `/programmes/${p.id}/${slugify(p.title)}`;
}

export function scheduleText(p: ProgrammeRow): string {
  return describeSchedule({ schedule: scheduleOfRow(p), startDate: p.startDate, startTime: p.startTime, endTime: p.endTime, timeZone: p.timeZone });
}

async function orgTimeZone(tx: Pick<Tx, "select">) {
  const [row] = await tx.select({ tz: settings.timeZone }).from(settings).where(eq(settings.id, 1));
  return row && isValidTimeZone(row.tz) ? row.tz : "UTC";
}

// ---- generating sessions (PRG-2, PRG-3) ---------------------------------------

/**
 * Brings a programme's sessions in line with its schedule, up to the
 * horizon. Only sessions starting after `after` are touched, so past ones
 * stay as they were (PRG-3). A session staff changed on its own keeps its
 * times and place; one they skipped stays skipped while the rule still
 * has it. Sessions the rule no longer has are removed, unless they were
 * changed on their own or have attendance.
 */
export async function materialise(tx: Tx, p: ProgrammeRow, after: Date): Promise<void> {
  const today = toLocal(new Date(), p.timeZone).date;
  const horizon = addDays(today, HORIZON_DAYS);
  const wanted = p.status === "cancelled" ? [] : occurrences(scheduleOfRow(p), p.startDate, horizon);
  const timesOf = (d: string) => ({ startsAt: toInstant(d, p.startTime, p.timeZone), endsAt: toInstant(d, p.endTime, p.timeZone) });

  const existing = await tx.select().from(programmeSessions).where(eq(programmeSessions.programmeId, p.id));
  const byDate = new Map(existing.map((s) => [s.occurrence, s]));
  const keep = new Set(wanted);

  for (const d of wanted) {
    const t = timesOf(d);
    if (t.startsAt <= after) continue;
    const s = byDate.get(d);
    if (!s) await tx.insert(programmeSessions).values({ programmeId: p.id, occurrence: d, ...t });
    else if (!s.changed && (s.startsAt.getTime() !== t.startsAt.getTime() || s.endsAt.getTime() !== t.endsAt.getTime()))
      await tx.update(programmeSessions).set({ ...t, remindedAt: null }).where(eq(programmeSessions.id, s.id));
  }
  const gone = existing.filter((s) => !keep.has(s.occurrence) && s.startsAt > after && !s.changed).map((s) => s.id);
  if (gone.length) {
    const attended = new Set(
      (await tx.select({ id: sessionAttendance.sessionId }).from(sessionAttendance).where(inArray(sessionAttendance.sessionId, gone))).map((r) => r.id),
    );
    const removable = gone.filter((id) => !attended.has(id));
    if (removable.length) await tx.delete(programmeSessions).where(inArray(programmeSessions.id, removable));
  }
}

/** The worker's daily run: every active programme's sessions reach the horizon. */
export async function extendAllSessions(ctx: Pick<DataContext, "db"> = {}): Promise<number> {
  const db = resolveDb(ctx);
  const rows = await db.select().from(programmes).where(and(eq(programmes.status, "active"), sql`${programmes.rrule} IS NOT NULL`));
  const now = new Date();
  for (const p of rows) await db.transaction((tx) => materialise(tx, p, now));
  return rows.length;
}

// ---- staff (PRG-1 to PRG-6) ---------------------------------------------------

export async function createProgramme(ctx: DataContext, input: ProgrammeInput): Promise<string> {
  requirePermission(ctx.caller, "events.manage");
  const v = programmeInput.parse(input);
  const schedule = scheduleOf(v);
  const startDate = firstSession(schedule, v.startDate);
  const db = resolveDb(ctx);
  return db.transaction(async (tx) => {
    const timeZone = await orgTimeZone(tx);
    const [row] = await tx
      .insert(programmes)
      .values({
        title: v.title,
        description: v.description,
        summary: v.summary || null,
        location: v.location,
        tags: v.tags,
        visibility: v.visibility,
        thankYous: v.thankYous === "send",
        memberLimit: v.memberLimit,
        timeZone,
        startDate,
        startTime: v.startTime,
        endTime: v.endTime,
        rrule: toRRule(schedule, startDate),
        createdBy: ctx.caller.kind === "person" ? ctx.caller.personId : null,
      })
      .returning();
    // A new programme gets all its sessions, past ones too, for the record.
    await materialise(tx, row!, new Date(0));
    await appendAudit(tx, ctx.caller, "programme.create", "programme", row!.id);
    return row!.id;
  });
}

export type ProgrammeUpdate = "saved" | "not-found" | "cancelled" | "limit-below-members";

/**
 * PRG-3, PRG-5: a new schedule, times or place apply to future sessions
 * only, and members are told.
 */
export async function updateProgramme(ctx: DataContext, id: string, input: ProgrammeInput, origin: string): Promise<ProgrammeUpdate> {
  requirePermission(ctx.caller, "events.manage");
  const v = programmeInput.parse(input);
  const { db, keys } = resolve(ctx);
  return db.transaction(async (tx) => {
    const [before] = await tx.select().from(programmes).where(eq(programmes.id, id)).for("update");
    if (!before) return "not-found";
    if (before.status === "cancelled") return "cancelled";
    if (v.memberLimit !== null) {
      const [{ n }] = (await tx.select({ n: sql<number>`count(*)::int` }).from(programmeMembers).where(and(eq(programmeMembers.programmeId, id), eq(programmeMembers.status, "member")))) as [{ n: number }];
      if (n > v.memberLimit) return "limit-below-members";
    }
    const schedule = scheduleOf(v);
    const startDate = firstSession(schedule, v.startDate);
    const rrule = toRRule(schedule, startDate);
    const [after] = await tx
      .update(programmes)
      .set({
        title: v.title,
        description: v.description,
        summary: v.summary || null,
        location: v.location,
        tags: v.tags,
        visibility: v.visibility,
        thankYous: v.thankYous === "send",
        memberLimit: v.memberLimit,
        startDate,
        startTime: v.startTime,
        endTime: v.endTime,
        rrule,
        updatedAt: new Date(),
      })
      .where(eq(programmes.id, id))
      .returning();
    const rescheduled = rrule !== before.rrule || startDate !== before.startDate || v.startTime !== before.startTime || v.endTime !== before.endTime;
    const moved = rescheduled || v.location !== before.location;
    if (rescheduled) await materialise(tx, after!, new Date());
    if (moved) await notifyMembers(tx, keys, id, "programme-changed", { programme: after!.title, schedule: scheduleText(after!), place: after!.location, link: origin + programmePath(after!) });
    await appendAudit(tx, ctx.caller, moved ? "programme.reschedule" : "programme.update", "programme", id);
    return "saved";
  });
}

/** PRG-5: the programme ends; its future sessions go, and members are told. */
export async function cancelProgramme(ctx: DataContext, id: string): Promise<boolean> {
  requirePermission(ctx.caller, "events.manage");
  const { db, keys } = resolve(ctx);
  return db.transaction(async (tx) => {
    const [p] = await tx
      .update(programmes)
      .set({ status: "cancelled", cancelledAt: new Date(), updatedAt: new Date() })
      .where(and(eq(programmes.id, id), eq(programmes.status, "active")))
      .returning();
    if (!p) return false;
    await tx
      .update(programmeSessions)
      .set({ status: "cancelled" })
      .where(and(eq(programmeSessions.programmeId, id), gt(programmeSessions.startsAt, new Date())));
    await notifyMembers(tx, keys, id, "programme-cancelled", { programme: p.title });
    await appendAudit(tx, ctx.caller, "programme.cancel", "programme", id);
    return true;
  });
}

export const sessionChangeInput = z
  .object({
    date: date("Choose a date."),
    startTime: time("Choose a start time."),
    endTime: time("Choose an end time."),
    location: z.string().trim().min(1, "Say where it is.").max(300),
  })
  .refine((v) => v.endTime > v.startTime, { path: ["endTime"], message: "End after the start, on the same day." });

export type SessionChange = "saved" | "not-found" | "past";

/** PRG-3, PRG-5: one session's date, times or place, without changing the others. Its members are told. */
export async function changeSession(ctx: DataContext, sessionId: string, input: z.input<typeof sessionChangeInput>, origin: string): Promise<SessionChange> {
  requirePermission(ctx.caller, "events.manage");
  const v = sessionChangeInput.parse(input);
  const { db, keys } = resolve(ctx);
  return db.transaction(async (tx) => {
    const found = await sessionWithProgramme(tx, sessionId);
    if (!found) return "not-found";
    const { session, programme: p } = found;
    if (session.endsAt <= new Date()) return "past";
    const startsAt = toInstant(v.date, v.startTime, p.timeZone);
    const endsAt = toInstant(v.date, v.endTime, p.timeZone);
    const location = v.location === p.location ? null : v.location;
    const [s] = await tx
      .update(programmeSessions)
      .set({ startsAt, endsAt, location, changed: true, status: "scheduled", remindedAt: null })
      .where(eq(programmeSessions.id, sessionId))
      .returning();
    await notifyMembers(tx, keys, p.id, "session-changed", { programme: p.title, when: describeTime(startsAt, endsAt, p.timeZone), place: s!.location ?? p.location, link: origin + programmePath(p) }, session.occurrence);
    await appendAudit(tx, ctx.caller, "session.change", "session", sessionId);
    return "saved";
  });
}

/** PRG-3, PRG-5: skips one session, or puts a skipped one back. Its members are told when it's skipped. */
export async function setSessionCancelled(ctx: DataContext, sessionId: string, cancelled: boolean, origin: string): Promise<SessionChange> {
  requirePermission(ctx.caller, "events.manage");
  const { db, keys } = resolve(ctx);
  return db.transaction(async (tx) => {
    const found = await sessionWithProgramme(tx, sessionId);
    if (!found) return "not-found";
    const { session, programme: p } = found;
    if (session.endsAt <= new Date()) return "past";
    if ((session.status === "cancelled") === cancelled) return "saved";
    await tx.update(programmeSessions).set({ status: cancelled ? "cancelled" : "scheduled", remindedAt: null }).where(eq(programmeSessions.id, sessionId));
    if (cancelled)
      await notifyMembers(tx, keys, p.id, "session-cancelled", { programme: p.title, when: describeTime(session.startsAt, session.endsAt, p.timeZone), link: origin + programmePath(p) }, session.occurrence);
    await appendAudit(tx, ctx.caller, cancelled ? "session.skip" : "session.restore", "session", sessionId);
    return "saved";
  });
}

async function sessionWithProgramme(tx: Tx, sessionId: string) {
  const [row] = await tx
    .select({ session: programmeSessions, programme: programmes })
    .from(programmeSessions)
    .innerJoin(programmes, eq(programmes.id, programmeSessions.programmeId))
    .where(eq(programmeSessions.id, sessionId))
    .for("update", { of: programmeSessions });
  return row ?? null;
}

/**
 * Emails a programme's members. With an occurrence date, only members who
 * come on that session's weekday (PRG-7).
 */
async function notifyMembers(
  tx: Tx,
  keys: Parameters<typeof queueEmail>[1],
  programmeId: string,
  template: "programme-changed" | "programme-cancelled" | "session-changed" | "session-cancelled",
  payload: Record<string, string>,
  occurrence?: string,
) {
  const members = await tx
    .select({ personId: programmeMembers.personId, days: programmeMembers.days })
    .from(programmeMembers)
    .where(and(eq(programmeMembers.programmeId, programmeId), eq(programmeMembers.status, "member")));
  const day = occurrence ? weekdayOf(occurrence) : null;
  for (const m of members) {
    if (!m.personId) continue;
    if (day && m.days.length && !m.days.includes(day)) continue;
    await queueEmail(tx, keys, m.personId, template, payload);
  }
}

// ---- reading, for staff -------------------------------------------------------

export type TeamProgramme = ProgrammeRow & {
  schedule: Schedule;
  scheduleText: string;
  members: number;
  nextSession: SessionRow | null;
};

async function membersCount(db: Pick<Tx, "select">, ids: string[]) {
  if (!ids.length) return new Map<string, number>();
  const rows = await db
    .select({ id: programmeMembers.programmeId, n: sql<number>`count(*)::int` })
    .from(programmeMembers)
    .where(and(inArray(programmeMembers.programmeId, ids), eq(programmeMembers.status, "member")))
    .groupBy(programmeMembers.programmeId);
  return new Map(rows.map((r) => [r.id, r.n]));
}

async function nextSessions(db: Pick<Tx, "select" | "selectDistinctOn">, ids: string[]) {
  if (!ids.length) return new Map<string, SessionRow>();
  const rows = await db
    .selectDistinctOn([programmeSessions.programmeId])
    .from(programmeSessions)
    .where(and(inArray(programmeSessions.programmeId, ids), eq(programmeSessions.status, "scheduled"), gt(programmeSessions.endsAt, new Date())))
    .orderBy(programmeSessions.programmeId, asc(programmeSessions.startsAt));
  return new Map(rows.map((s) => [s.programmeId, s]));
}

function toTeam(p: ProgrammeRow, members: Map<string, number>, next: Map<string, SessionRow>): TeamProgramme {
  return { ...p, schedule: scheduleOfRow(p), scheduleText: scheduleText(p), members: members.get(p.id) ?? 0, nextSession: next.get(p.id) ?? null };
}

/** Current programmes (with a session still to come), or ended and cancelled ones. */
export async function listTeamProgrammes(ctx: DataContext, options: { past?: boolean; page?: number } = {}) {
  requirePermission(ctx.caller, "events.read");
  const db = resolveDb(ctx);
  const page = Math.max(1, options.page ?? 1);
  const upcoming = sql`EXISTS (SELECT 1 FROM programme_sessions s WHERE s.programme_id = ${programmes.id} AND s.status = 'scheduled' AND s.ends_at > now())`;
  const rows = await db
    .select()
    .from(programmes)
    .where(options.past ? sql`${programmes.status} = 'cancelled' OR NOT ${upcoming}` : and(eq(programmes.status, "active"), upcoming))
    .orderBy(options.past ? desc(programmes.updatedAt) : asc(programmes.title))
    .limit(PAGE_SIZE + 1)
    .offset((page - 1) * PAGE_SIZE);
  const ids = rows.map((p) => p.id);
  const [members, next] = await Promise.all([membersCount(db, ids), nextSessions(db, ids)]);
  return { programmes: rows.slice(0, PAGE_SIZE).map((p) => toTeam(p, members, next)), hasMore: rows.length > PAGE_SIZE, page };
}

export async function getTeamProgramme(ctx: DataContext, id: string): Promise<TeamProgramme | null> {
  requirePermission(ctx.caller, "events.read");
  const db = resolveDb(ctx);
  const [p] = await db.select().from(programmes).where(eq(programmes.id, id));
  if (!p) return null;
  const [members, next] = await Promise.all([membersCount(db, [id]), nextSessions(db, [id])]);
  return toTeam(p, members, next);
}

export type TeamSession = SessionRow & { local: { date: string; startTime: string; endTime: string }; place: string; past: boolean };

/** A programme's sessions in a date range (local dates, inclusive), for staff. */
export async function listSessions(ctx: DataContext, programmeId: string, range: { from: string; to: string }): Promise<TeamSession[]> {
  requirePermission(ctx.caller, "events.read");
  const db = resolveDb(ctx);
  const [p] = await db.select().from(programmes).where(eq(programmes.id, programmeId));
  if (!p) return [];
  const rows = await db
    .select()
    .from(programmeSessions)
    .where(and(eq(programmeSessions.programmeId, programmeId), gte(programmeSessions.startsAt, toInstant(range.from, "00:00", p.timeZone)), lte(programmeSessions.startsAt, toInstant(range.to, "23:59", p.timeZone))))
    .orderBy(asc(programmeSessions.startsAt));
  const now = new Date();
  return rows.map((s) => {
    const start = toLocal(s.startsAt, p.timeZone);
    return { ...s, local: { date: start.date, startTime: start.time, endTime: toLocal(s.endsAt, p.timeZone).time }, place: s.location ?? p.location, past: s.endsAt <= now };
  });
}

/** The form's values for an existing programme, to edit it. */
export function inputOf(p: ProgrammeRow): Record<string, string | string[]> {
  const s = scheduleOfRow(p);
  const repeat = s.repeat === "monthly-weekday" ? (s.last ? "monthly-last-weekday" : "monthly-weekday") : s.repeat;
  const end = s.repeat === "once" ? null : s.end;
  return {
    title: p.title,
    description: p.description,
    summary: p.summary ?? "",
    location: p.location,
    tags: p.tags.join(", "),
    visibility: p.visibility,
    thankYous: p.thankYous ? "send" : "off",
    memberLimit: p.memberLimit ? String(p.memberLimit) : "",
    startDate: p.startDate,
    startTime: p.startTime,
    endTime: p.endTime,
    repeat,
    interval: s.repeat === "once" ? "1" : String(s.interval),
    days: s.repeat === "weekly" ? s.days : [],
    ends: end && "count" in end ? "count" : "until",
    until: end && "until" in end ? end.until : "",
    count: end && "count" in end ? String(end.count) : "",
  };
}
