import { and, asc, eq, gt, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { requirePermission } from "@/access/policies";
import { emailIndex } from "@/crypto/blind-index";
import { decryptOptional, encryptOptional } from "@/crypto/envelope";
import { describeTime, minutesBetween } from "@/domain/events";
import { WEEKDAYS, weekdayOf, type Weekday } from "@/domain/recurrence";
import { appendAudit } from "./audit";
import { resolve, resolveDb, type DataContext } from "./context";
import type { Tx } from "./db";
import { loadDataKey, loadDataKeys } from "./keys";
import { queueEmail } from "./outbox";
import { rosterFieldsFor } from "./participation";
import { decryptPerson } from "./people";
import { programmePath, scheduleOfRow, scheduleText, type ProgrammeRow } from "./programmes";
import { people, programmeMembers, programmes, programmeSessions, sessionAttendance } from "./schema";

// Programme members (SGN-6, SGN-7, PRG-6, PRG-7) and their attendance at
// each session (HRS-1, HRS-2). Members link to people by random ID only;
// personal details are decrypted for staff as their role allows (STF-3).

const attendanceReason = (id: string) => ({ table: "session_attendance", column: "adjustment_reason", rowId: id });

export const daysInput = z.preprocess((v) => (v === undefined || v === null || v === "" ? [] : typeof v === "string" ? [v] : v), z.array(z.enum(WEEKDAYS)).max(7));

/**
 * PRG-7: the days a member may choose: a weekly programme's days, when it
 * has more than one. Other programmes have none to choose.
 */
export function choosableDays(p: Pick<ProgrammeRow, "rrule" | "startDate">): Weekday[] {
  const s = scheduleOfRow(p);
  return s.repeat === "weekly" && s.days.length > 1 ? s.days : [];
}

/** Every day the member comes, when they chose all of them, is stored as none: "every session". */
function normaliseDays(p: ProgrammeRow, days: Weekday[]): Weekday[] {
  const choosable = choosableDays(p);
  const chosen = [...new Set(days)].filter((d) => choosable.includes(d));
  return chosen.length === choosable.length ? [] : chosen;
}

export type JoinOutcome = "joined" | "already" | "full" | "not-found" | "no-days";

/**
 * Makes a person a member and emails them (SGN-3), within a transaction
 * that holds the programme's row, so two people can't take the last place
 * (PRG-6). For SGN-6 (a volunteer joining) and SGN-7 (staff adding).
 */
export async function enrol(tx: Tx, keys: Parameters<typeof queueEmail>[1], programmeId: string, personId: string, days: Weekday[], origin: string): Promise<JoinOutcome> {
  const [p] = await tx.select().from(programmes).where(eq(programmes.id, programmeId)).for("update");
  if (!p || p.status !== "active") return "not-found";
  const [existing] = await tx
    .select({ id: programmeMembers.id })
    .from(programmeMembers)
    .where(and(eq(programmeMembers.programmeId, programmeId), eq(programmeMembers.personId, personId), eq(programmeMembers.status, "member")));
  if (existing) return "already";
  if (p.memberLimit !== null) {
    const [{ n }] = (await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(programmeMembers)
      .where(and(eq(programmeMembers.programmeId, programmeId), eq(programmeMembers.status, "member")))) as [{ n: number }];
    if (n >= p.memberLimit) return "full";
  }
  // Days that aren't the programme's own don't count; none chosen means every session.
  const choosable = choosableDays(p);
  if (days.length && choosable.length && !days.some((d) => choosable.includes(d))) return "no-days";
  await tx.insert(programmeMembers).values({ programmeId, personId, days: normaliseDays(p, days) });
  await queueEmail(tx, keys, personId, "programme-joined", { programme: p.title, schedule: scheduleText(p), place: p.location, link: origin + programmePath(p) });
  return "joined";
}

/** Ends a membership and emails the person (SGN-3). */
export async function leave(tx: Tx, keys: Parameters<typeof queueEmail>[1], memberId: string, origin: string): Promise<{ programmeId: string } | null> {
  const [row] = await tx
    .select({ m: programmeMembers, p: programmes })
    .from(programmeMembers)
    .innerJoin(programmes, eq(programmes.id, programmeMembers.programmeId))
    .where(and(eq(programmeMembers.id, memberId), eq(programmeMembers.status, "member")))
    .for("update", { of: programmeMembers });
  if (!row) return null;
  await tx.update(programmeMembers).set({ status: "left", leftAt: new Date() }).where(eq(programmeMembers.id, memberId));
  if (row.m.personId && row.p.status === "active") await queueEmail(tx, keys, row.m.personId, "programme-left", { programme: row.p.title, link: origin + programmePath(row.p) });
  return { programmeId: row.p.id };
}

// ---- staff: members (SGN-7, PRG-7) ---------------------------------------------

export type Member = {
  memberId: string;
  personId: string;
  days: Weekday[];
  joinedAt: Date;
  name: string;
  email?: string;
  phone?: string | null;
  emergencyContacts?: { name: string; phone: string }[];
  healthNotes?: string | null;
};

async function decryptMembers(db: ReturnType<typeof resolveDb>, keys: Parameters<typeof loadDataKeys>[1], caller: DataContext["caller"], rows: { m: typeof programmeMembers.$inferSelect; person: typeof people.$inferSelect }[]) {
  const show = rosterFieldsFor(caller);
  const dataKeys = await loadDataKeys(db, keys, rows.map((r) => r.person.id));
  const out: Member[] = [];
  for (const { m, person } of rows) {
    const key = dataKeys.get(person.id);
    if (!key) continue;
    const p = decryptPerson(key, person);
    out.push({
      memberId: m.id,
      personId: person.id,
      days: m.days as Weekday[],
      joinedAt: m.joinedAt,
      name: p.preferredName ? `${p.fullName} (${p.preferredName})` : p.fullName,
      ...(show.contact ? { email: p.email, phone: p.phone } : {}),
      ...(show.emergency ? { emergencyContacts: p.emergencyContacts } : {}),
      ...(show.health ? { healthNotes: p.healthNotes } : {}),
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** SGN-7: a programme's members. Reading them decrypts personal data, so it is audited (AUD-1). */
export async function getMembers(ctx: DataContext, programmeId: string): Promise<Member[] | null> {
  requirePermission(ctx.caller, "roster.read");
  if (!z.uuid().safeParse(programmeId).success) return null;
  const { db, keys } = resolve(ctx);
  const [p] = await db.select({ id: programmes.id }).from(programmes).where(eq(programmes.id, programmeId));
  if (!p) return null;
  const rows = await db
    .select({ m: programmeMembers, person: people })
    .from(programmeMembers)
    .innerJoin(people, eq(people.id, programmeMembers.personId))
    .where(and(eq(programmeMembers.programmeId, programmeId), eq(programmeMembers.status, "member")))
    .orderBy(asc(programmeMembers.joinedAt));
  const members = await decryptMembers(db, keys, ctx.caller, rows);
  await appendAudit(db, ctx.caller, "members.view", "programme", programmeId, { records: rows.length });
  return members;
}

export type AddMemberOutcome = JoinOutcome | "no-volunteer";

/** SGN-7: staff add a volunteer by email address; the volunteer is emailed as if they had joined. */
export async function addMember(ctx: DataContext, programmeId: string, email: string, days: Weekday[], origin: string): Promise<AddMemberOutcome> {
  requirePermission(ctx.caller, "roster.manage");
  if (!z.uuid().safeParse(programmeId).success) return "not-found";
  const { db, keys } = resolve(ctx);
  return db.transaction(async (tx) => {
    const [person] = await tx.select({ id: people.id, kind: people.kind, status: people.status }).from(people).where(eq(people.emailIndex, emailIndex(keys, email)));
    if (!person || person.kind !== "volunteer" || person.status !== "active") return "no-volunteer";
    const outcome = await enrol(tx, keys, programmeId, person.id, days, origin);
    if (outcome === "joined") await appendAudit(tx, ctx.caller, "members.add", "programme", programmeId);
    return outcome;
  });
}

/** SGN-7: staff take a member off the programme at any time; they're emailed. */
export async function removeMember(ctx: DataContext, memberId: string, origin: string): Promise<boolean> {
  requirePermission(ctx.caller, "roster.manage");
  if (!z.uuid().safeParse(memberId).success) return false;
  const { db, keys } = resolve(ctx);
  return db.transaction(async (tx) => {
    const done = await leave(tx, keys, memberId, origin);
    if (done) await appendAudit(tx, ctx.caller, "members.remove", "programme", done.programmeId);
    return Boolean(done);
  });
}

/** PRG-7: staff change which of a weekly programme's days a member comes. */
export async function setMemberDays(ctx: DataContext, memberId: string, days: Weekday[]): Promise<"saved" | "not-found" | "no-days"> {
  requirePermission(ctx.caller, "roster.manage");
  if (!z.uuid().safeParse(memberId).success) return "not-found";
  const db = resolveDb(ctx);
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ m: programmeMembers, p: programmes })
      .from(programmeMembers)
      .innerJoin(programmes, eq(programmes.id, programmeMembers.programmeId))
      .where(and(eq(programmeMembers.id, memberId), eq(programmeMembers.status, "member")))
      .for("update", { of: programmeMembers });
    if (!row) return "not-found";
    if (!days.some((d) => choosableDays(row.p).includes(d))) return "no-days";
    await tx.update(programmeMembers).set({ days: normaliseDays(row.p, days) }).where(eq(programmeMembers.id, memberId));
    await appendAudit(tx, ctx.caller, "members.days", "programme", row.p.id);
    return "saved";
  });
}

// ---- staff: attendance at a session (HRS-1, HRS-2, PRG-7) ---------------------

export type SessionEntry = {
  personId: string;
  name: string;
  status: "attended" | "absent" | null;
  minutes: number | null;
  attendanceId: string | null;
  adjustmentReason: string | null;
  /** No longer a member, or not one of their days, but attendance was recorded. */
  extra: boolean;
  email?: string;
  phone?: string | null;
  emergencyContacts?: { name: string; phone: string }[];
  healthNotes?: string | null;
};

export type SessionSheet = {
  programme: ProgrammeRow;
  session: typeof programmeSessions.$inferSelect & { place: string; started: boolean; scheduledMinutes: number };
  entries: SessionEntry[];
};

/**
 * Who to expect at a session: the members who come on that day (PRG-7)
 * and hadn't left by then, and anyone whose attendance was recorded.
 * Audited (AUD-1).
 */
export async function getSessionSheet(ctx: DataContext, sessionId: string): Promise<SessionSheet | null> {
  requirePermission(ctx.caller, "roster.read");
  if (!z.uuid().safeParse(sessionId).success) return null;
  const { db, keys } = resolve(ctx);
  const [row] = await db
    .select({ s: programmeSessions, p: programmes })
    .from(programmeSessions)
    .innerJoin(programmes, eq(programmes.id, programmeSessions.programmeId))
    .where(eq(programmeSessions.id, sessionId));
  if (!row) return null;
  const { s, p } = row;
  const day = weekdayOf(s.occurrence);
  const members = await db
    .select({ m: programmeMembers, person: people })
    .from(programmeMembers)
    .innerJoin(people, eq(people.id, programmeMembers.personId))
    .where(
      and(
        eq(programmeMembers.programmeId, p.id),
        // Members who hadn't left by then. Those who joined later are listed
        // too, so staff can mark a newcomer they added after the session.
        or(isNull(programmeMembers.leftAt), gt(programmeMembers.leftAt, s.startsAt)),
        sql`(cardinality(${programmeMembers.days}) = 0 OR ${day} = ANY(${programmeMembers.days}))`,
      ),
    );
  const marks = await db.select({ a: sessionAttendance, person: people }).from(sessionAttendance).innerJoin(people, eq(people.id, sessionAttendance.personId)).where(eq(sessionAttendance.sessionId, sessionId));

  const byPerson = new Map<string, { person: typeof people.$inferSelect; a?: typeof sessionAttendance.$inferSelect; member: boolean }>();
  for (const { person } of members) byPerson.set(person.id, { person, member: true });
  for (const { a, person } of marks) byPerson.set(person.id, { ...(byPerson.get(person.id) ?? { person, member: false }), a });

  const show = rosterFieldsFor(ctx.caller);
  const dataKeys = await loadDataKeys(db, keys, [...byPerson.keys()]);
  const entries: SessionEntry[] = [];
  for (const [personId, { person, a, member }] of byPerson) {
    const key = dataKeys.get(personId);
    if (!key) continue;
    const d = decryptPerson(key, person);
    entries.push({
      personId,
      name: d.preferredName ? `${d.fullName} (${d.preferredName})` : d.fullName,
      status: a?.status ?? null,
      minutes: a?.minutes ?? null,
      attendanceId: a?.id ?? null,
      adjustmentReason: a && show.contact ? decryptOptional(key, attendanceReason(a.id), a.adjustmentReason) : null,
      extra: !member,
      ...(show.contact ? { email: d.email, phone: d.phone } : {}),
      ...(show.emergency ? { emergencyContacts: d.emergencyContacts } : {}),
      ...(show.health ? { healthNotes: d.healthNotes } : {}),
    });
  }
  entries.sort((x, y) => x.name.localeCompare(y.name));
  await appendAudit(db, ctx.caller, "session.view", "session", sessionId, { records: entries.length });
  return {
    programme: p,
    session: { ...s, place: s.location ?? p.location, started: s.startsAt <= new Date(), scheduledMinutes: minutesBetween(s.startsAt, s.endsAt) },
    entries,
  };
}

export type SessionMarkOutcome = "marked" | "not-started" | "not-found" | "cancelled";

/** HRS-1, HRS-2: once a session has started, staff mark a person attended or absent, or clear the mark. */
export async function markSession(ctx: DataContext, sessionId: string, personId: string, status: "attended" | "absent" | "unmarked"): Promise<SessionMarkOutcome> {
  requirePermission(ctx.caller, "roster.manage");
  if (!z.uuid().safeParse(sessionId).success || !z.uuid().safeParse(personId).success) return "not-found";
  const db = resolveDb(ctx);
  return db.transaction(async (tx) => {
    const [s] = await tx.select().from(programmeSessions).where(eq(programmeSessions.id, sessionId)).for("update");
    if (!s) return "not-found";
    if (s.status === "cancelled") return "cancelled";
    if (s.startsAt > new Date()) return "not-started";
    const [person] = await tx.select({ id: people.id }).from(people).where(and(eq(people.id, personId), eq(people.kind, "volunteer")));
    if (!person) return "not-found";
    if (status === "unmarked") {
      await tx.delete(sessionAttendance).where(and(eq(sessionAttendance.sessionId, sessionId), eq(sessionAttendance.personId, personId)));
    } else {
      const values = {
        status,
        minutes: status === "attended" ? minutesBetween(s.startsAt, s.endsAt) : null,
        adjustmentReason: null,
        markedBy: ctx.caller.kind === "person" ? ctx.caller.personId : null,
        markedAt: new Date(),
      };
      await tx
        .insert(sessionAttendance)
        .values({ sessionId, personId, ...values })
        .onConflictDoUpdate({ target: [sessionAttendance.sessionId, sessionAttendance.personId], set: values });
    }
    await appendAudit(tx, ctx.caller, `attendance.${status}`, "session", sessionId);
    return "marked";
  });
}

/** HRS-2: staff adjust a session's hours for one attendee, with a reason kept encrypted with the volunteer's key. */
export async function adjustSessionHours(ctx: DataContext, attendanceId: string, minutes: number, reason: string): Promise<"saved" | "not-attended"> {
  requirePermission(ctx.caller, "roster.manage");
  const m = z.number().int().min(0).max(1440).parse(minutes);
  const why = z.string().trim().min(3).max(500).parse(reason);
  const { db, keys } = resolve(ctx);
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(sessionAttendance).where(eq(sessionAttendance.id, attendanceId)).for("update");
    if (!row || row.status !== "attended" || !row.personId) return "not-attended";
    const key = await loadDataKey(tx, keys, row.personId);
    await tx
      .update(sessionAttendance)
      .set({ minutes: m, adjustmentReason: encryptOptional(key, attendanceReason(attendanceId), why), markedBy: ctx.caller.kind === "person" ? ctx.caller.personId : null, markedAt: new Date() })
      .where(eq(sessionAttendance.id, attendanceId));
    await appendAudit(tx, ctx.caller, "attendance.adjust", "session", row.sessionId);
    return "saved";
  });
}

/** For emails and pages: "Tuesday 1 December 2026, 09:00–11:00 (Asia/Singapore)". */
export function sessionTime(s: { startsAt: Date; endsAt: Date }, p: Pick<ProgrammeRow, "timeZone">) {
  return describeTime(s.startsAt, s.endsAt, p.timeZone);
}
