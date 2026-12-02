import { createHmac } from "node:crypto";
import { and, eq, gt, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import { requirePermission } from "@/access/policies";
import { ForbiddenError } from "@/access/roles";
import type { KeyRing } from "@/crypto/keys";
import { sameHash } from "@/crypto/tokens";
import { describeDay, describeTime, eventPath } from "@/domain/events";
import { weekdayOf } from "@/domain/recurrence";
import { appendAudit } from "./audit";
import { resolve, resolveDb, type DataContext } from "./context";
import type { Database, Tx } from "./db";
import { HOLDS_PLACE } from "./events";
import { feedbackToken } from "./followup";
import { queueEmail } from "./outbox";
import { programmePath } from "./programmes";
import { emailHealth, eventRoles, events, eventSignups, people, programmeMembers, programmes, programmeSessions, sessionAttendance, settings } from "./schema";

// Email beyond single confirmations: reminders (SGN-4), staff messages to
// an event's volunteers (EML-4), announcements volunteers can opt out of
// (EML-5), and the mail server's health (AUD-3). Each recipient gets their
// own copy through the outbox, so no one sees another's address.

export const messageInput = z.object({
  subject: z.string().trim().min(1, "Write a subject.").max(150),
  body: z.string().trim().min(1, "Write a message.").max(5000),
});

// ---- reminders (SGN-4) ------------------------------------------------------

/** Queues each due reminder once. Run by the worker every few minutes. */
export async function queueReminders(db: Database, keys: KeyRing, origin: string): Promise<number> {
  return db.transaction(async (tx) => {
    const [config] = await tx.select({ hours: settings.reminderHours }).from(settings).where(eq(settings.id, 1));
    const hours = config?.hours ?? 24;
    if (hours === 0) return 0;
    const now = new Date();
    const due = await tx
      .select({ signup: eventSignups, event: events, role: eventRoles.name })
      .from(eventSignups)
      .innerJoin(events, eq(events.id, eventSignups.eventId))
      .innerJoin(eventRoles, eq(eventRoles.id, eventSignups.roleId))
      .where(
        and(
          eq(eventSignups.status, "signed-up"),
          isNull(eventSignups.remindedAt),
          eq(events.status, "scheduled"),
          gt(events.startsAt, now),
          lte(events.startsAt, new Date(now.getTime() + hours * 3_600_000)),
        ),
      )
      .limit(500)
      .for("update", { of: eventSignups, skipLocked: true });
    for (const { signup, event, role } of due) {
      if (!signup.personId) continue;
      await queueEmail(tx, keys, signup.personId, "event-reminder", {
        event: event.title,
        role,
        when: describeTime(event.startsAt, event.endsAt, event.timeZone),
        place: event.location,
        link: origin + eventPath(event),
      });
      await tx.update(eventSignups).set({ remindedAt: now }).where(eq(eventSignups.id, signup.id));
    }
    return due.length + (await queueSessionReminders(tx, keys, origin, now, hours));
  });
}

/**
 * SGN-4, PRG-7: before each programme session, a reminder to each member
 * who comes on its weekday. Members who join after it was queued don't
 * get one for that session.
 */
async function queueSessionReminders(tx: Tx, keys: KeyRing, origin: string, now: Date, hours: number): Promise<number> {
  const due = await tx
    .select({ s: programmeSessions, p: programmes })
    .from(programmeSessions)
    .innerJoin(programmes, eq(programmes.id, programmeSessions.programmeId))
    .where(
      and(
        eq(programmeSessions.status, "scheduled"),
        eq(programmes.status, "active"),
        isNull(programmeSessions.remindedAt),
        gt(programmeSessions.startsAt, now),
        lte(programmeSessions.startsAt, new Date(now.getTime() + hours * 3_600_000)),
      ),
    )
    .limit(100)
    .for("update", { of: programmeSessions, skipLocked: true });
  let sent = 0;
  for (const { s, p } of due) {
    const day = weekdayOf(s.occurrence);
    const members = await tx
      .select({ personId: programmeMembers.personId, days: programmeMembers.days })
      .from(programmeMembers)
      .where(and(eq(programmeMembers.programmeId, p.id), eq(programmeMembers.status, "member")));
    for (const m of members) {
      if (!m.personId || (m.days.length && !m.days.includes(day))) continue;
      await queueEmail(tx, keys, m.personId, "session-reminder", {
        programme: p.title,
        when: describeTime(s.startsAt, s.endsAt, p.timeZone),
        place: s.location ?? p.location,
        link: origin + programmePath(p),
      });
      sent++;
    }
    await tx.update(programmeSessions).set({ remindedAt: now }).where(eq(programmeSessions.id, s.id));
  }
  return sent;
}

// ---- thank-yous (ENG-1, ENG-2) -------------------------------------------------

/** How long after the end a thank-you goes (ENG-1, assumed). */
export const THANK_YOU_DELAY_MS = 2 * 3_600_000;
/**
 * Attendance older than this isn't thanked: it keeps a newly installed
 * update from thanking everyone for everything they've ever done.
 */
export const THANK_YOU_WINDOW_MS = 3 * 86_400_000;

const hoursOf = (minutes: number | null) => Math.round(((minutes ?? 0) / 60) * 10) / 10;

/**
 * ENG-1: a thank-you with their hours to each volunteer marked attended,
 * once, 2 hours after the end, or when they're marked if that's later.
 * ENG-2: not for events or programmes staff turned it off for, nor for
 * volunteers who opted out. Run by the worker every 15 minutes.
 */
export async function queueThankYous(db: Database, keys: KeyRing, origin: string, now = new Date()): Promise<number> {
  const endedBefore = new Date(now.getTime() - THANK_YOU_DELAY_MS);
  const since = new Date(now.getTime() - THANK_YOU_WINDOW_MS);
  return db.transaction(async (tx) => {
    const signups = await tx
      .select({ id: eventSignups.id, personId: eventSignups.personId, minutes: eventSignups.minutes, event: events })
      .from(eventSignups)
      .innerJoin(events, eq(events.id, eventSignups.eventId))
      .innerJoin(people, eq(people.id, eventSignups.personId))
      .where(
        and(
          eq(eventSignups.status, "attended"),
          isNull(eventSignups.thankedAt),
          eq(events.thankYous, true),
          eq(people.thankYousOptOut, false),
          eq(people.status, "active"),
          lte(events.endsAt, endedBefore),
          or(gt(events.endsAt, since), gt(eventSignups.markedAt, since)),
        ),
      )
      .limit(500)
      .for("update", { of: eventSignups, skipLocked: true });
    for (const s of signups) {
      await queueEmail(tx, keys, s.personId!, "thank-you", {
        activity: s.event.title,
        when: describeDay(s.event.startsAt, s.event.timeZone),
        hours: hoursOf(s.minutes),
        // ENG-3: the link opens the "How was it?" page.
        link: `${origin}/feedback/${feedbackToken(keys, { kind: "e", id: s.id })}`,
      });
      await tx.update(eventSignups).set({ thankedAt: now }).where(eq(eventSignups.id, s.id));
    }
    const sessions = await tx
      .select({ id: sessionAttendance.id, personId: sessionAttendance.personId, minutes: sessionAttendance.minutes, startsAt: programmeSessions.startsAt, programme: programmes })
      .from(sessionAttendance)
      .innerJoin(programmeSessions, eq(programmeSessions.id, sessionAttendance.sessionId))
      .innerJoin(programmes, eq(programmes.id, programmeSessions.programmeId))
      .innerJoin(people, eq(people.id, sessionAttendance.personId))
      .where(
        and(
          eq(sessionAttendance.status, "attended"),
          isNull(sessionAttendance.thankedAt),
          eq(programmes.thankYous, true),
          eq(people.thankYousOptOut, false),
          eq(people.status, "active"),
          lte(programmeSessions.endsAt, endedBefore),
          or(gt(programmeSessions.endsAt, since), gt(sessionAttendance.markedAt, since)),
        ),
      )
      .limit(500)
      .for("update", { of: sessionAttendance, skipLocked: true });
    for (const s of sessions) {
      await queueEmail(tx, keys, s.personId!, "thank-you", {
        activity: s.programme.title,
        when: describeDay(s.startsAt, s.programme.timeZone),
        hours: hoursOf(s.minutes),
        link: `${origin}/feedback/${feedbackToken(keys, { kind: "s", id: s.id })}`,
      });
      await tx.update(sessionAttendance).set({ thankedAt: now }).where(eq(sessionAttendance.id, s.id));
    }
    return signups.length + sessions.length;
  });
}

// ---- staff messages (EML-4) -------------------------------------------------

/**
 * EML-4: staff write to everyone holding a place at an event. It's about
 * their own event, so it reaches those who opted out of announcements too.
 */
export async function messageEventVolunteers(ctx: DataContext, eventId: string, input: z.input<typeof messageInput>, origin: string): Promise<number> {
  requirePermission(ctx.caller, "messages.send");
  const message = messageInput.parse(input);
  if (!z.uuid().safeParse(eventId).success) return 0;
  const { db, keys } = resolve(ctx);
  return db.transaction(async (tx) => {
    const [event] = await tx.select().from(events).where(eq(events.id, eventId));
    if (!event) return 0;
    const recipients = await tx
      .selectDistinct({ personId: eventSignups.personId })
      .from(eventSignups)
      .innerJoin(people, eq(people.id, eventSignups.personId))
      .where(and(eq(eventSignups.eventId, eventId), inArray(eventSignups.status, HOLDS_PLACE), eq(people.status, "active")));
    for (const { personId } of recipients) {
      await queueEmail(tx, keys, personId!, "staff-message", { ...message, event: event.title, link: origin + eventPath(event) });
    }
    await appendAudit(tx, ctx.caller, "message.event", "event", eventId);
    return recipients.length;
  });
}

// ---- announcements and opting out (EML-5) -----------------------------------

/** A link that opts its holder out of announcements, without signing in. */
export function unsubscribeToken(keys: KeyRing, personId: string): string {
  const mac = createHmac("sha256", keys.blindIndexKey).update(`unsubscribe|${personId}`).digest("base64url");
  return `${personId}.${mac}`;
}

function personFromToken(keys: KeyRing, token: string): string | null {
  const [personId, mac] = token.split(".");
  if (!personId || !mac || !z.uuid().safeParse(personId).success) return null;
  return sameHash(unsubscribeToken(keys, personId), token) ? personId : null;
}

/** EML-5: an announcement to every active volunteer who hasn't opted out. */
export async function announce(ctx: DataContext, input: z.input<typeof messageInput>, origin: string): Promise<number> {
  requirePermission(ctx.caller, "messages.announce");
  const message = messageInput.parse(input);
  const { db, keys } = resolve(ctx);
  return db.transaction(async (tx) => {
    const recipients = await tx
      .select({ id: people.id })
      .from(people)
      .where(and(eq(people.kind, "volunteer"), eq(people.status, "active"), eq(people.announcementsOptOut, false)))
      .limit(50_000);
    for (const { id } of recipients) {
      await queueEmail(tx, keys, id, "announcement", { ...message, unsubscribe: `${origin}/unsubscribe/${unsubscribeToken(keys, id)}` });
    }
    await appendAudit(tx, ctx.caller, "message.announce", "people", String(recipients.length));
    return recipients.length;
  });
}

/** EML-5: how many an announcement would reach now, and how many opted out. */
export async function announcementAudience(ctx: DataContext): Promise<{ recipients: number; optedOut: number }> {
  requirePermission(ctx.caller, "messages.announce");
  const { db } = resolve(ctx);
  const [row] = await db
    .select({
      recipients: sql<number>`count(*) filter (where not ${people.announcementsOptOut})::int`,
      optedOut: sql<number>`count(*) filter (where ${people.announcementsOptOut})::int`,
    })
    .from(people)
    .where(and(eq(people.kind, "volunteer"), eq(people.status, "active")));
  return { recipients: row?.recipients ?? 0, optedOut: row?.optedOut ?? 0 };
}

/** EML-4: how many a message about an event would reach now. */
export async function eventMessageAudience(ctx: DataContext, eventId: string): Promise<number> {
  requirePermission(ctx.caller, "messages.send");
  if (!z.uuid().safeParse(eventId).success) return 0;
  const { db } = resolve(ctx);
  const [row] = await db
    .select({ n: sql<number>`count(distinct ${eventSignups.personId})::int` })
    .from(eventSignups)
    .innerJoin(people, eq(people.id, eventSignups.personId))
    .where(and(eq(eventSignups.eventId, eventId), inArray(eventSignups.status, HOLDS_PLACE), eq(people.status, "active")));
  return row?.n ?? 0;
}

export type EmailPreferences = { announcements: boolean; thankYous: boolean };

/** EML-5, ENG-2: which optional emails a volunteer gets. */
export async function getOwnEmailPreferences(ctx: DataContext): Promise<EmailPreferences> {
  if (ctx.caller.kind !== "person" || ctx.caller.role !== "volunteer") throw new ForbiddenError();
  const [row] = await resolveDb(ctx)
    .select({ announcements: people.announcementsOptOut, thankYous: people.thankYousOptOut })
    .from(people)
    .where(eq(people.id, ctx.caller.personId));
  return { announcements: !row?.announcements, thankYous: !row?.thankYous };
}

export async function setOwnEmailPreferences(ctx: DataContext, wanted: EmailPreferences) {
  if (ctx.caller.kind !== "person" || ctx.caller.role !== "volunteer") throw new ForbiddenError();
  const db = resolveDb(ctx);
  const before = await getOwnEmailPreferences(ctx);
  await db.update(people).set({ announcementsOptOut: !wanted.announcements, thankYousOptOut: !wanted.thankYous }).where(eq(people.id, ctx.caller.personId));
  if (before.announcements !== wanted.announcements)
    await appendAudit(db, ctx.caller, wanted.announcements ? "announcements.opt-in" : "announcements.opt-out", "person", ctx.caller.personId);
  if (before.thankYous !== wanted.thankYous)
    await appendAudit(db, ctx.caller, wanted.thankYous ? "thank-yous.opt-in" : "thank-yous.opt-out", "person", ctx.caller.personId);
}

/** EML-5: the unsubscribe link, valid without signing in. Says only whether it worked. */
export async function unsubscribe(ctx: { db?: Database; keys?: KeyRing }, token: string): Promise<boolean> {
  const { db, keys } = resolve({ ...ctx, caller: { kind: "system", job: "unsubscribe" } });
  const personId = personFromToken(keys, token);
  if (!personId) return false;
  const updated = await db.update(people).set({ announcementsOptOut: true }).where(eq(people.id, personId)).returning({ id: people.id });
  if (updated.length) await appendAudit(db, personId, "announcements.unsubscribe", "person", personId);
  return updated.length > 0;
}

export async function unsubscribeIsValid(ctx: { keys?: KeyRing }, token: string): Promise<boolean> {
  const { keys } = resolve({ ...ctx, caller: { kind: "system", job: "unsubscribe" } });
  return personFromToken(keys, token) !== null;
}

// ---- the mail server's health (AUD-3) ---------------------------------------

export type EmailHealth = { ok: boolean; problem: string | null; checkedAt: Date | null; lastOkAt: Date | null };

export async function recordEmailHealth(db: Database, ok: boolean, problem: string | null = null) {
  const now = new Date();
  await db
    .update(emailHealth)
    .set({ ok, problem: ok ? null : problem?.slice(0, 60) ?? "unknown", checkedAt: now, ...(ok ? { lastOkAt: now } : {}) })
    .where(eq(emailHealth.id, 1));
}

export async function getEmailHealth(db: Database): Promise<EmailHealth> {
  const [row] = await db.select().from(emailHealth).where(eq(emailHealth.id, 1));
  return row ?? { ok: true, problem: null, checkedAt: null, lastOkAt: null };
}

