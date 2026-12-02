import { randomBytes } from "node:crypto";
import { and, eq, gt, isNull, lte, ne } from "drizzle-orm";
import { z } from "zod";
import { requirePermission } from "@/access/policies";
import { ForbiddenError } from "@/access/roles";
import { acceptsShort, acceptsToken, codesFor, nextStepAt, OPENS_BEFORE_MS, stepAt } from "@/domain/checkin";
import { minutesBetween } from "@/domain/events";
import { appendAudit } from "./audit";
import { resolveDb, type DataContext } from "./context";
import type { Database, Tx } from "./db";
import { checkinDisplays, events, eventSignups, programmeMembers, programmes, programmeSessions, sessionAttendance } from "./schema";

// CHK-1 to CHK-8: QR check-in. Staff start a display for an event or one
// programme session; volunteers who are signed up, or members, scan its
// code (or type the short code) and are marked attended at once. Optional
// for every event and session; staff can always mark by hand (CHK-1).

export type Target = { eventId: string } | { sessionId: string };
type Display = typeof checkinDisplays.$inferSelect;

const isUuid = (v: string) => z.uuid().safeParse(v).success;
const live = (d: Display, now = new Date()) => !d.revokedAt && d.validFrom <= now && now < d.validUntil;

/** What a display is for: the event, or the session and its programme. */
async function targetOf(db: Pick<Database, "select">, target: Target) {
  if ("eventId" in target) {
    if (!isUuid(target.eventId)) return null;
    const [e] = await db.select().from(events).where(eq(events.id, target.eventId));
    return e ? { title: e.title, startsAt: e.startsAt, endsAt: e.endsAt, timeZone: e.timeZone, cancelled: e.status === "cancelled" } : null;
  }
  if (!isUuid(target.sessionId)) return null;
  const [row] = await db
    .select({ s: programmeSessions, p: programmes })
    .from(programmeSessions)
    .innerJoin(programmes, eq(programmes.id, programmeSessions.programmeId))
    .where(eq(programmeSessions.id, target.sessionId));
  return row
    ? { title: row.p.title, startsAt: row.s.startsAt, endsAt: row.s.endsAt, timeZone: row.p.timeZone, cancelled: row.s.status === "cancelled" || row.p.status === "cancelled" }
    : null;
}
const targetOfDisplay = (db: Pick<Database, "select">, d: Display) => targetOf(db, d.eventId ? { eventId: d.eventId } : { sessionId: d.sessionId! });
const targetWhere = (target: Target) => ("eventId" in target ? eq(checkinDisplays.eventId, target.eventId) : eq(checkinDisplays.sessionId, target.sessionId));

// ---- staff (CHK-1, CHK-2) ------------------------------------------------------

export type StartOutcome = { displayId: string } | "not-found" | "cancelled" | "ended";

/** CHK-2: a display for an event or session, valid from 30 minutes before it starts until it ends. One that's live already is reused. */
export async function startCheckIn(ctx: DataContext, target: Target): Promise<StartOutcome> {
  requirePermission(ctx.caller, "roster.manage");
  const db = resolveDb(ctx);
  return db.transaction(async (tx) => {
    const t = await targetOf(tx, target);
    if (!t) return "not-found";
    if (t.cancelled) return "cancelled";
    const now = new Date();
    if (t.endsAt <= now) return "ended";
    const [existing] = await tx
      .select({ id: checkinDisplays.id })
      .from(checkinDisplays)
      .where(and(targetWhere(target), isNull(checkinDisplays.revokedAt), gt(checkinDisplays.validUntil, now)));
    if (existing) return { displayId: existing.id };
    const [row] = await tx
      .insert(checkinDisplays)
      .values({
        ...target,
        secret: randomBytes(32).toString("base64url"),
        validFrom: new Date(t.startsAt.getTime() - OPENS_BEFORE_MS),
        validUntil: t.endsAt,
        createdBy: ctx.caller.kind === "person" ? ctx.caller.personId : null,
      })
      .returning({ id: checkinDisplays.id });
    await appendAudit(tx, ctx.caller, "checkin.start", "eventId" in target ? "event" : "session", "eventId" in target ? target.eventId : target.sessionId);
    return { displayId: row!.id };
  });
}

/** CHK-2: staff stop a display at any time. Returns what it was for. */
export async function stopCheckIn(ctx: DataContext, displayId: string): Promise<Target | null> {
  requirePermission(ctx.caller, "roster.manage");
  if (!isUuid(displayId)) return null;
  const db = resolveDb(ctx);
  const [row] = await db
    .update(checkinDisplays)
    .set({ revokedAt: new Date() })
    .where(and(eq(checkinDisplays.id, displayId), isNull(checkinDisplays.revokedAt)))
    .returning();
  if (!row) return null;
  await appendAudit(db, ctx.caller, "checkin.stop", "check-in", displayId);
  return row.eventId ? { eventId: row.eventId } : { sessionId: row.sessionId! };
}

export type DisplaySummary = { id: string; validFrom: Date; validUntil: Date };

/** The display that's open, or opening, for an event or session, for staff. */
export async function currentDisplay(ctx: DataContext, target: Target): Promise<DisplaySummary | null> {
  requirePermission(ctx.caller, "roster.read");
  if (!isUuid("eventId" in target ? target.eventId : target.sessionId)) return null;
  const [row] = await resolveDb(ctx)
    .select({ id: checkinDisplays.id, validFrom: checkinDisplays.validFrom, validUntil: checkinDisplays.validUntil })
    .from(checkinDisplays)
    .where(and(targetWhere(target), isNull(checkinDisplays.revokedAt), gt(checkinDisplays.validUntil, new Date())));
  return row ?? null;
}

// ---- the display (CHK-2, CHK-3) -------------------------------------------------

export type DisplayView =
  | { state: "unknown" }
  | { state: "stopped" | "ended"; title: string }
  | { state: "early"; title: string; startsAt: Date; timeZone: string; opensAt: Date }
  | { state: "live"; title: string; startsAt: Date; timeZone: string; token: string; short: string; changesAt: number };

/** What a check-in display shows now: no personal data, and no sign-in needed (CHK-2). */
export async function displayView(ctx: Pick<DataContext, "db">, displayId: string, now = Date.now()): Promise<DisplayView> {
  if (!isUuid(displayId)) return { state: "unknown" };
  const db = resolveDb(ctx);
  const [d] = await db.select().from(checkinDisplays).where(eq(checkinDisplays.id, displayId));
  if (!d) return { state: "unknown" };
  const t = await targetOfDisplay(db, d);
  if (!t) return { state: "unknown" };
  if (d.revokedAt || t.cancelled) return { state: "stopped", title: t.title };
  if (now >= d.validUntil.getTime()) return { state: "ended", title: t.title };
  if (now < d.validFrom.getTime()) return { state: "early", title: t.title, startsAt: t.startsAt, timeZone: t.timeZone, opensAt: d.validFrom };
  const codes = codesFor(d.secret, stepAt(now));
  return { state: "live", title: t.title, startsAt: t.startsAt, timeZone: t.timeZone, ...codes, changesAt: nextStepAt(now) };
}

/** The title a display is for, for the check-in pages. */
export async function checkInTitle(ctx: Pick<DataContext, "db">, displayId: string): Promise<string | null> {
  const view = await displayView(ctx, displayId);
  return view.state === "unknown" ? null : view.title;
}

// ---- volunteers (CHK-4 to CHK-6) --------------------------------------------------

export type CheckInOutcome = "checked-in" | "already" | "not-signed-up" | "closed";

async function liveDisplay(db: Pick<Database, "select">, displayId: string): Promise<Display | null> {
  if (!isUuid(displayId)) return null;
  const [d] = await db.select().from(checkinDisplays).where(eq(checkinDisplays.id, displayId));
  return d && live(d) ? d : null;
}

/** CHK-3: whether a scanned token is current for a live display. For signed-out visitors, before they sign in. */
export async function tokenIsCurrent(ctx: Pick<DataContext, "db">, displayId: string, token: string): Promise<boolean> {
  const d = await liveDisplay(resolveDb(ctx), displayId);
  return Boolean(d && acceptsToken(d.secret, token));
}

/** CHK-4: the live display whose current short code this is, if any. */
export async function displayForShortCode(ctx: Pick<DataContext, "db">, typed: string): Promise<string | null> {
  const now = new Date();
  const displays = await resolveDb(ctx)
    .select()
    .from(checkinDisplays)
    .where(and(isNull(checkinDisplays.revokedAt), lte(checkinDisplays.validFrom, now), gt(checkinDisplays.validUntil, now)));
  return displays.find((d) => acceptsShort(d.secret, typed, now.getTime()))?.id ?? null;
}

function volunteerOf(ctx: DataContext) {
  if (ctx.caller.kind !== "person" || ctx.caller.role !== "volunteer") throw new ForbiddenError();
  return ctx.caller.personId;
}

/** CHK-4, CHK-6: a scanned code, checked and then used, at once. */
export async function checkInWithToken(ctx: DataContext, displayId: string, token: string): Promise<CheckInOutcome> {
  const personId = volunteerOf(ctx);
  const db = resolveDb(ctx);
  const d = await liveDisplay(db, displayId);
  if (!d || !acceptsToken(d.secret, token)) return "closed";
  return checkIn(db, d, personId);
}

/**
 * Plan 5.6: a check-in carried through sign-in, from a code that was
 * current when scanned. It completes while the display is still live.
 */
export async function checkInCarried(ctx: DataContext, displayId: string): Promise<CheckInOutcome> {
  const personId = volunteerOf(ctx);
  const db = resolveDb(ctx);
  const d = await liveDisplay(db, displayId);
  return d ? checkIn(db, d, personId) : "closed";
}

/** CHK-4, CHK-5: marks a volunteer who's signed up, or a member, attended, with the event's or session's length as their hours. */
async function checkIn(db: Database, d: Display, personId: string): Promise<CheckInOutcome> {
  return db.transaction(async (tx: Tx) => {
    const now = new Date();
    if (d.eventId) {
      const [row] = await tx
        .select({ signup: eventSignups, event: events })
        .from(eventSignups)
        .innerJoin(events, eq(events.id, eventSignups.eventId))
        .where(and(eq(eventSignups.eventId, d.eventId), eq(eventSignups.personId, personId), ne(eventSignups.status, "cancelled")))
        .for("update", { of: eventSignups });
      if (!row) return "not-signed-up";
      if (row.event.status === "cancelled") return "closed";
      if (row.signup.status === "attended") return "already";
      await tx
        .update(eventSignups)
        .set({ status: "attended", minutes: minutesBetween(row.event.startsAt, row.event.endsAt), adjustmentReason: null, markedBy: personId, markedAt: now })
        .where(eq(eventSignups.id, row.signup.id));
      await appendAudit(tx, personId, "checkin.self", "event", d.eventId);
      return "checked-in";
    }
    const [s] = await tx.select().from(programmeSessions).where(eq(programmeSessions.id, d.sessionId!));
    if (!s || s.status === "cancelled") return "closed";
    const [member] = await tx
      .select({ id: programmeMembers.id })
      .from(programmeMembers)
      .where(and(eq(programmeMembers.programmeId, s.programmeId), eq(programmeMembers.personId, personId), eq(programmeMembers.status, "member")));
    if (!member) return "not-signed-up";
    const [mark] = await tx
      .select()
      .from(sessionAttendance)
      .where(and(eq(sessionAttendance.sessionId, s.id), eq(sessionAttendance.personId, personId)))
      .for("update");
    if (mark?.status === "attended") return "already";
    const values = { status: "attended" as const, minutes: minutesBetween(s.startsAt, s.endsAt), adjustmentReason: null, markedBy: personId, markedAt: now };
    await tx
      .insert(sessionAttendance)
      .values({ sessionId: s.id, personId, ...values })
      .onConflictDoUpdate({ target: [sessionAttendance.sessionId, sessionAttendance.personId], set: values });
    await appendAudit(tx, personId, "checkin.self", "session", s.id);
    return "checked-in";
  });
}
