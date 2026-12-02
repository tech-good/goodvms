import { createHmac } from "node:crypto";
import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { requirePermission } from "@/access/policies";
import type { KeyRing } from "@/crypto/keys";
import { decryptOptional, encryptOptional } from "@/crypto/envelope";
import { sameHash } from "@/crypto/tokens";
import { describeDay } from "@/domain/events";
import { weekdayOf } from "@/domain/recurrence";
import { appendAudit } from "./audit";
import { resolve, type DataContext } from "./context";
import type { Database, Tx } from "./db";
import { loadDataKey, loadDataKeys } from "./keys";
import { queueEmail } from "./outbox";
import { decryptPerson } from "./people";
import { events, eventSignups, feedback, followUps, people, programmeMembers, programmes, programmeSessions, sessionAttendance } from "./schema";

// Follow-up (ENG-3 to ENG-6): the rating a thank-you email asks for, and
// the "to follow up" list of regulars who seem to have stopped, with its
// weekly digest for staff. The volunteer never sees the list.

const DAY = 86_400_000;
/** ENG-3: how long a thank-you's rating link works (assumed). */
export const FEEDBACK_DAYS = 30;
export const RATINGS = { great: 3, ok: 2, "not-great": 1 } as const;
export type Rating = keyof typeof RATINGS;
const RATING_NAMES: Record<number, Rating> = { 3: "great", 2: "ok", 1: "not-great" };

const commentRef = (id: string) => ({ table: "feedback", column: "comment", rowId: id });
const noteRef = (id: string) => ({ table: "follow_ups", column: "note", rowId: id });

// ---- the rating (ENG-3) -----------------------------------------------------------

type Target = { kind: "e" | "s"; id: string };

/** The thank-you email's link: an HMAC of the attendance, with no expiry of its own. */
export function feedbackToken(keys: KeyRing, target: Target): string {
  const mac = createHmac("sha256", keys.blindIndexKey).update(`feedback|${target.kind}|${target.id}`).digest("base64url").slice(0, 32);
  return `${target.kind}.${target.id}.${mac}`;
}

function targetOf(keys: KeyRing, token: string): Target | null {
  const [kind, id] = token.split(".");
  if ((kind !== "e" && kind !== "s") || !id || !z.uuid().safeParse(id).success) return null;
  return sameHash(feedbackToken(keys, { kind, id }), token) ? { kind, id } : null;
}

type Attended = { personId: string; title: string; when: string; thankedAt: Date; eventId: string | null; programmeId: string | null; signupId: string | null; attendanceId: string | null };

/** What a rating is for, if its link is genuine and still works. */
async function attendedFor(db: Pick<Database, "select">, keys: KeyRing, token: string, now = new Date()): Promise<Attended | null> {
  const target = targetOf(keys, token);
  if (!target) return null;
  const since = new Date(now.getTime() - FEEDBACK_DAYS * DAY);
  if (target.kind === "e") {
    const [row] = await db
      .select({ s: eventSignups, e: events })
      .from(eventSignups)
      .innerJoin(events, eq(events.id, eventSignups.eventId))
      .where(and(eq(eventSignups.id, target.id), eq(eventSignups.status, "attended"), isNotNull(eventSignups.personId), gt(eventSignups.thankedAt, since)));
    if (!row) return null;
    return { personId: row.s.personId!, title: row.e.title, when: describeDay(row.e.startsAt, row.e.timeZone), thankedAt: row.s.thankedAt!, eventId: row.e.id, programmeId: null, signupId: row.s.id, attendanceId: null };
  }
  const [row] = await db
    .select({ a: sessionAttendance, s: programmeSessions, p: programmes })
    .from(sessionAttendance)
    .innerJoin(programmeSessions, eq(programmeSessions.id, sessionAttendance.sessionId))
    .innerJoin(programmes, eq(programmes.id, programmeSessions.programmeId))
    .where(and(eq(sessionAttendance.id, target.id), eq(sessionAttendance.status, "attended"), isNotNull(sessionAttendance.personId), gt(sessionAttendance.thankedAt, since)));
  if (!row) return null;
  return { personId: row.a.personId!, title: row.p.title, when: describeDay(row.s.startsAt, row.p.timeZone), thankedAt: row.a.thankedAt!, eventId: null, programmeId: row.p.id, signupId: null, attendanceId: row.a.id };
}

/** For the rating page: what it's about, or null when the link has expired or isn't genuine. Opening it records nothing. */
export async function feedbackPrompt(ctx: Pick<DataContext, "db" | "keys">, token: string): Promise<{ title: string; when: string; rating: Rating | null } | null> {
  const { db, keys } = resolve({ ...ctx, caller: { kind: "system", job: "feedback" } });
  const a = await attendedFor(db, keys, token);
  if (!a) return null;
  const [existing] = await db.select({ rating: feedback.rating }).from(feedback).where(a.signupId ? eq(feedback.signupId, a.signupId) : eq(feedback.attendanceId, a.attendanceId!));
  return { title: a.title, when: a.when, rating: existing ? RATING_NAMES[existing.rating]! : null };
}

export const feedbackInput = z.object({
  token: z.string().min(40).max(120),
  rating: z.enum(["great", "ok", "not-great"]),
  comment: z.string().trim().max(1000, "At most 1,000 characters.").optional().default(""),
});

/** ENG-3: records a rating and optional comment; a later one replaces it. Comments are encrypted (ENC-1). */
export async function recordFeedback(ctx: Pick<DataContext, "db" | "keys">, input: z.input<typeof feedbackInput>): Promise<"saved" | "expired"> {
  const v = feedbackInput.parse(input);
  const { db, keys } = resolve({ ...ctx, caller: { kind: "system", job: "feedback" } });
  return db.transaction(async (tx) => {
    const a = await attendedFor(tx, keys, v.token);
    if (!a) return "expired";
    const key = await loadDataKey(tx, keys, a.personId);
    const where = a.signupId ? eq(feedback.signupId, a.signupId) : eq(feedback.attendanceId, a.attendanceId!);
    const [existing] = await tx.select({ id: feedback.id }).from(feedback).where(where);
    const id = existing?.id ?? crypto.randomUUID();
    const values = { rating: RATINGS[v.rating], comment: encryptOptional(key, commentRef(id), v.comment || null), updatedAt: new Date() };
    if (existing) await tx.update(feedback).set(values).where(eq(feedback.id, id));
    else await tx.insert(feedback).values({ id, signupId: a.signupId, attendanceId: a.attendanceId, eventId: a.eventId, programmeId: a.programmeId, personId: a.personId, ...values });
    await appendAudit(tx, a.personId, "feedback.give", a.eventId ? "event" : "programme", (a.eventId ?? a.programmeId)!);
    return "saved";
  });
}

export type FeedbackSummary = { counts: Record<Rating, number>; comments: { rating: Rating; comment: string; at: Date }[] };

/** ENG-3: the ratings and comments for an event or programme, for staff, without names. */
export async function feedbackSummary(ctx: DataContext, scope: { eventId: string } | { programmeId: string }): Promise<FeedbackSummary> {
  requirePermission(ctx.caller, "feedback.read");
  const { db, keys } = resolve(ctx);
  const rows = await db
    .select()
    .from(feedback)
    .where("eventId" in scope ? eq(feedback.eventId, scope.eventId) : eq(feedback.programmeId, scope.programmeId))
    .orderBy(desc(feedback.updatedAt));
  const counts: Record<Rating, number> = { great: 0, ok: 0, "not-great": 0 };
  for (const r of rows) counts[RATING_NAMES[r.rating]!]++;
  const withComments = rows.filter((r) => r.comment && r.personId).slice(0, 100);
  const dataKeys = await loadDataKeys(db, keys, [...new Set(withComments.map((r) => r.personId!))]);
  const comments = withComments.flatMap((r) => {
    const key = dataKeys.get(r.personId!);
    const comment = key ? decryptOptional(key, commentRef(r.id), r.comment) : null;
    return comment ? [{ rating: RATING_NAMES[r.rating]!, comment, at: r.updatedAt }] : [];
  });
  if (comments.length) await appendAudit(db, ctx.caller, "feedback.view", "eventId" in scope ? "event" : "programme", "eventId" in scope ? scope.eventId : scope.programmeId, { records: comments.length });
  return { counts, comments };
}

// ---- the "to follow up" list (ENG-4) -----------------------------------------------

/** ENG-4 (assumed): events. */
export const EVENTS_MIN = 3;
export const EVENTS_WINDOW_MONTHS = 6;
export const EVENTS_QUIET_MONTHS = 2;
/** ENG-4 (assumed): programmes. */
export const MISSED_IN_A_ROW = 3;
export const ATTENDED_BEFORE = 3;

const monthsAgo = (now: Date, months: number) => {
  const d = new Date(now);
  d.setUTCMonth(d.getUTCMonth() - months);
  return d;
};

/** Whether this absence was listed already: an open row, or a closed one since they last came. */
async function listedAlready(tx: Tx, personId: string, kind: "events" | "programme", programmeId: string | null, lastAttendedAt: Date) {
  const [row] = await tx
    .select({ id: followUps.id })
    .from(followUps)
    .where(
      and(
        eq(followUps.personId, personId),
        eq(followUps.kind, kind),
        programmeId ? eq(followUps.programmeId, programmeId) : isNull(followUps.programmeId),
        sql`(${followUps.closedAt} IS NULL OR ${followUps.lastAttendedAt} >= ${lastAttendedAt})`,
      ),
    );
  return Boolean(row);
}

/**
 * ENG-4: nightly. Adds regulars who seem to have stopped, and takes off
 * anyone who came back (or, for a programme, left it). Returns what changed.
 */
export async function updateFollowUps(db: Database, now = new Date()): Promise<{ added: number; closed: number }> {
  return db.transaction(async (tx) => {
    let added = 0;
    let closed = 0;
    const active = and(eq(people.kind, "volunteer"), eq(people.status, "active"));

    // Events: at least 3 in the past 6 months, none in the past 2, and nothing coming up.
    const windowStart = monthsAgo(now, EVENTS_WINDOW_MONTHS);
    const quietStart = monthsAgo(now, EVENTS_QUIET_MONTHS);
    const regulars = await tx
      .select({ personId: eventSignups.personId, last: sql<Date>`max(${events.startsAt})`.mapWith((v: string) => new Date(v)), n: sql<number>`count(*)::int` })
      .from(eventSignups)
      .innerJoin(events, eq(events.id, eventSignups.eventId))
      .innerJoin(people, eq(people.id, eventSignups.personId))
      .where(and(eq(eventSignups.status, "attended"), gt(events.startsAt, windowStart), lt(events.startsAt, now), active))
      .groupBy(eventSignups.personId);
    const upcoming = new Set(
      (
        await tx
          .select({ personId: eventSignups.personId })
          .from(eventSignups)
          .innerJoin(events, eq(events.id, eventSignups.eventId))
          .where(and(eq(eventSignups.status, "signed-up"), eq(events.status, "scheduled"), gt(events.startsAt, now)))
      ).map((r) => r.personId),
    );
    for (const r of regulars) {
      if (!r.personId || r.n < EVENTS_MIN || r.last >= quietStart || upcoming.has(r.personId)) continue;
      if (await listedAlready(tx, r.personId, "events", null, r.last)) continue;
      await tx.insert(followUps).values({ personId: r.personId, kind: "events", lastAttendedAt: r.last, detectedAt: now });
      added++;
    }
    // Back at an event, or signed up for one: off the list.
    const openEvents = await tx.select().from(followUps).where(and(eq(followUps.kind, "events"), isNull(followUps.closedAt)));
    for (const f of openEvents) {
      const [back] = await tx
        .select({ id: eventSignups.id })
        .from(eventSignups)
        .innerJoin(events, eq(events.id, eventSignups.eventId))
        .where(
          and(
            eq(eventSignups.personId, f.personId),
            // A second's margin: the database keeps microseconds, JavaScript milliseconds.
            sql`((${eventSignups.status} = 'attended' AND ${events.startsAt} > ${f.lastAttendedAt}::timestamptz + interval '1 second') OR (${eventSignups.status} = 'signed-up' AND ${events.startsAt} > ${now}))`,
          ),
        )
        .limit(1);
      if (back) {
        await tx.update(followUps).set({ closedAt: now, closedReason: "returned" }).where(eq(followUps.id, f.id));
        closed++;
      }
    }

    // Programmes: the member's last 3 marked sessions on their days all missed, after attending at least 3.
    const live = await tx.select().from(programmes).where(eq(programmes.status, "active"));
    for (const p of live) {
      const sessions = await tx
        .select({ id: programmeSessions.id, startsAt: programmeSessions.startsAt, occurrence: programmeSessions.occurrence })
        .from(programmeSessions)
        .where(
          and(
            eq(programmeSessions.programmeId, p.id),
            eq(programmeSessions.status, "scheduled"),
            lt(programmeSessions.endsAt, now),
            // Only sessions where staff marked attendance count (assumed).
            sql`EXISTS (SELECT 1 FROM ${sessionAttendance} WHERE ${sessionAttendance.sessionId} = ${programmeSessions.id})`,
          ),
        )
        .orderBy(asc(programmeSessions.startsAt));
      if (sessions.length < MISSED_IN_A_ROW + ATTENDED_BEFORE) continue;
      const members = await tx
        .select({ personId: programmeMembers.personId, days: programmeMembers.days, joinedAt: programmeMembers.joinedAt })
        .from(programmeMembers)
        .innerJoin(people, eq(people.id, programmeMembers.personId))
        .where(and(eq(programmeMembers.programmeId, p.id), eq(programmeMembers.status, "member"), active));
      const attended = new Set(
        (
          await tx
            .select({ key: sql<string>`${sessionAttendance.sessionId} || ':' || ${sessionAttendance.personId}` })
            .from(sessionAttendance)
            .where(and(eq(sessionAttendance.status, "attended"), inArray(sessionAttendance.sessionId, sessions.map((s) => s.id))))
        ).map((r) => r.key),
      );
      for (const m of members) {
        if (!m.personId) continue;
        const theirs = sessions.filter((s) => s.startsAt >= m.joinedAt && (!m.days.length || m.days.includes(weekdayOf(s.occurrence))));
        const came = theirs.filter((s) => attended.has(`${s.id}:${m.personId}`));
        const lastCame = came.at(-1);
        if (!lastCame || came.length < ATTENDED_BEFORE) continue;
        const missedSince = theirs.filter((s) => s.startsAt > lastCame.startsAt).length;
        if (missedSince < MISSED_IN_A_ROW) continue;
        if (await listedAlready(tx, m.personId, "programme", p.id, lastCame.startsAt)) continue;
        await tx.insert(followUps).values({ personId: m.personId, kind: "programme", programmeId: p.id, lastAttendedAt: lastCame.startsAt, detectedAt: now });
        added++;
      }
    }
    // Back at a session: off the list. Left the programme: off it too.
    const openProgrammes = await tx.select().from(followUps).where(and(eq(followUps.kind, "programme"), isNull(followUps.closedAt)));
    for (const f of openProgrammes) {
      const [member] = await tx
        .select({ id: programmeMembers.id })
        .from(programmeMembers)
        .where(and(eq(programmeMembers.programmeId, f.programmeId!), eq(programmeMembers.personId, f.personId), eq(programmeMembers.status, "member")));
      const [back] = await tx
        .select({ id: sessionAttendance.id })
        .from(sessionAttendance)
        .innerJoin(programmeSessions, eq(programmeSessions.id, sessionAttendance.sessionId))
        .where(and(eq(programmeSessions.programmeId, f.programmeId!), eq(sessionAttendance.personId, f.personId), eq(sessionAttendance.status, "attended"), sql`${programmeSessions.startsAt} > ${f.lastAttendedAt}::timestamptz + interval '1 second'`))
        .limit(1);
      if (!member || back) {
        await tx.update(followUps).set({ closedAt: now, closedReason: member ? "returned" : "left" }).where(eq(followUps.id, f.id));
        closed++;
      }
    }
    return { added, closed };
  });
}

// ---- the weekly digest (ENG-5) ------------------------------------------------------

/** ENG-5: weekly. Each admin and staff member is told how many names are new; no names in email. */
export async function sendFollowUpDigest(db: Database, keys: KeyRing, origin: string): Promise<number> {
  return db.transaction(async (tx) => {
    const fresh = await tx
      .select({ id: followUps.id })
      .from(followUps)
      .where(and(isNull(followUps.closedAt), isNull(followUps.notifiedAt)))
      .for("update", { skipLocked: true });
    if (!fresh.length) return 0;
    const team = await tx
      .select({ id: people.id })
      .from(people)
      .where(and(eq(people.kind, "team"), eq(people.status, "active"), inArray(people.role, ["admin", "staff"])));
    for (const member of team) await queueEmail(tx, keys, member.id, "follow-up-digest", { count: fresh.length, link: `${origin}/team/follow-up` });
    await tx.update(followUps).set({ notifiedAt: new Date() }).where(inArray(followUps.id, fresh.map((f) => f.id)));
    return fresh.length;
  });
}

// ---- the staff page (ENG-5, ENG-6) --------------------------------------------------

export type FollowUpEntry = {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  kind: "events" | "programme";
  programme: string | null;
  lastAttendedAt: Date;
  detectedAt: Date;
  closedAt: Date | null;
  closedBy: string | null;
  note: string | null;
};

/** ENG-6: the open names, and those followed up in the past 90 days, for admins and staff. Logged as viewing records. */
export async function listFollowUps(ctx: DataContext): Promise<{ open: FollowUpEntry[]; done: FollowUpEntry[] }> {
  requirePermission(ctx.caller, "followups.manage");
  const { db, keys } = resolve(ctx);
  const since = new Date(Date.now() - 90 * DAY);
  const rows = await db
    .select({ f: followUps, person: people, programme: programmes.title })
    .from(followUps)
    .innerJoin(people, eq(people.id, followUps.personId))
    .leftJoin(programmes, eq(programmes.id, followUps.programmeId))
    .where(sql`${followUps.closedAt} IS NULL OR (${followUps.closedReason} = 'followed-up' AND ${followUps.closedAt} > ${since})`)
    .orderBy(asc(followUps.detectedAt))
    .limit(500);
  const closers = [...new Set(rows.map((r) => r.f.closedBy).filter((id): id is string => Boolean(id)))];
  const ids = [...new Set([...rows.map((r) => r.person.id), ...closers])];
  const dataKeys = await loadDataKeys(db, keys, ids);
  const teamRows = closers.length ? await db.select().from(people).where(inArray(people.id, closers)) : [];
  const teamNames = new Map(teamRows.flatMap((t) => (dataKeys.get(t.id) ? [[t.id, decryptPerson(dataKeys.get(t.id)!, t).fullName] as const] : [])));
  const out: FollowUpEntry[] = [];
  for (const { f, person, programme } of rows) {
    const key = dataKeys.get(person.id);
    if (!key) continue;
    const p = decryptPerson(key, person);
    out.push({
      id: f.id,
      name: p.preferredName ? `${p.fullName} (${p.preferredName})` : p.fullName,
      email: p.email,
      phone: p.phone,
      kind: f.kind,
      programme,
      lastAttendedAt: f.lastAttendedAt,
      detectedAt: f.detectedAt,
      closedAt: f.closedAt,
      closedBy: f.closedBy ? (teamNames.get(f.closedBy) ?? null) : null,
      note: decryptOptional(key, noteRef(f.id), f.note),
    });
  }
  if (out.length) await appendAudit(db, ctx.caller, "follow-up.view", "people", String(out.length), { records: out.length });
  return { open: out.filter((e) => !e.closedAt), done: out.filter((e) => e.closedAt).reverse() };
}

/** How many names are open, for the team's menu. */
export async function openFollowUpCount(ctx: DataContext): Promise<number> {
  requirePermission(ctx.caller, "followups.manage");
  const { db } = resolve(ctx);
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(followUps).where(isNull(followUps.closedAt));
  return row?.n ?? 0;
}

export const followedUpInput = z.object({
  followUpId: z.uuid(),
  note: z.string().trim().max(2000, "At most 2,000 characters.").optional().default(""),
});

/** ENG-5: someone followed up, with a note kept encrypted with the volunteer's key. */
export async function markFollowedUp(ctx: DataContext, input: z.input<typeof followedUpInput>): Promise<boolean> {
  requirePermission(ctx.caller, "followups.manage");
  const v = followedUpInput.parse(input);
  const { db, keys, caller } = resolve(ctx);
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(followUps).where(and(eq(followUps.id, v.followUpId), isNull(followUps.closedAt))).for("update");
    if (!row) return false;
    const key = await loadDataKey(tx, keys, row.personId);
    await tx
      .update(followUps)
      .set({ closedAt: new Date(), closedReason: "followed-up", closedBy: caller.kind === "person" ? caller.personId : null, note: encryptOptional(key, noteRef(row.id), v.note || null) })
      .where(eq(followUps.id, row.id));
    await appendAudit(tx, caller, "follow-up.done", "person", row.personId, { records: 1 });
    return true;
  });
}

/** For erasure: comments go; ratings stay in the counts, unlinked (HRS-5). Follow-ups go with the person. */
export async function eraseFeedback(tx: Tx, personId: string) {
  await tx.update(feedback).set({ comment: null }).where(eq(feedback.personId, personId));
}

/** PRV-4: the ratings and comments a volunteer gave, for their own download. */
export async function ownFeedback(tx: Pick<Database, "select">, keys: KeyRing, personId: string) {
  const rows = await tx
    .select({ f: feedback, event: events.title, programme: programmes.title })
    .from(feedback)
    .leftJoin(events, eq(events.id, feedback.eventId))
    .leftJoin(programmes, eq(programmes.id, feedback.programmeId))
    .where(eq(feedback.personId, personId))
    .orderBy(asc(feedback.createdAt));
  if (!rows.length) return [];
  const key = await loadDataKey(tx as Tx, keys, personId);
  return rows.map((r) => ({ for: r.event ?? r.programme ?? "", rating: RATING_NAMES[r.f.rating]!, comment: decryptOptional(key, commentRef(r.f.id), r.f.comment), at: r.f.updatedAt.toISOString() }));
}
