import { and, asc, eq, inArray, isNotNull, isNull, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { requirePermission } from "@/access/policies";
import { ForbiddenError, type Caller } from "@/access/roles";
import { emailIndex } from "@/crypto/blind-index";
import type { KeyRing } from "@/crypto/keys";
import { appendAudit } from "./audit";
import { resolve, resolveDb, type DataContext } from "./context";
import type { Database, Tx } from "./db";
import { loadDataKey, loadDataKeys } from "./keys";
import { queueEmail } from "./outbox";
import { decryptField, decryptOptional } from "@/crypto/envelope";
import { decryptPerson, encryptProfile, personRef, type Person } from "./people";
import { profileSchema } from "./profile";
import { certificates, consents, eventRoles, events, eventSignups, people, programmeMembers, programmes, programmeSessions, sessionAttendance, settings } from "./schema";
import { eraseFeedback, ownFeedback } from "./followup";
import { fieldErrors } from "./volunteers";

// The privacy toolkit: a volunteer's own data (PRV-4), corrections by the
// team (PRV-5), erasure (PRV-6, ENC-6), retention (PRV-7), and bulk export
// by admins (ACC-7).

// ---- erasure (PRV-6, ENC-6, HRS-5) ------------------------------------------

/**
 * Deletes the person and their data key in one go. Their sign-ups stay,
 * unlinked, so hours still count (HRS-5); notes about them are cleared.
 * The audit entry names them by their random ID only.
 */
async function erase(tx: Tx, personId: string, actor: Caller | string | null, reason: "self" | "admin" | "retention") {
  await tx.update(eventSignups).set({ adjustmentReason: null }).where(eq(eventSignups.personId, personId));
  await tx.update(sessionAttendance).set({ adjustmentReason: null }).where(eq(sessionAttendance.personId, personId));
  // Memberships end, so the erased don't hold a programme's places.
  await tx.update(programmeMembers).set({ status: "left", leftAt: new Date() }).where(and(eq(programmeMembers.personId, personId), eq(programmeMembers.status, "member")));
  // ENG-3: their comments go; their ratings stay in the counts, unlinked.
  await eraseFeedback(tx, personId);
  const deleted = await tx.delete(people).where(eq(people.id, personId)).returning({ id: people.id });
  if (deleted.length) await appendAudit(tx, actor, `person.erase.${reason}`, "person", personId);
  return deleted.length > 0;
}

/** PRV-6: a volunteer erases their own account. Their sessions go with it. */
export async function eraseOwnAccount(ctx: DataContext): Promise<void> {
  if (ctx.caller.kind !== "person" || ctx.caller.role !== "volunteer") throw new ForbiddenError();
  const personId = ctx.caller.personId;
  await resolveDb(ctx).transaction((tx) => erase(tx, personId, personId, "self"));
}

/** PRV-6: an admin erases a volunteer, after a fresh code (checked by the action). */
export async function eraseVolunteer(ctx: DataContext, personId: string): Promise<boolean> {
  requirePermission(ctx.caller, "people.erase");
  if (!z.uuid().safeParse(personId).success) return false;
  const db = resolveDb(ctx);
  return db.transaction(async (tx) => {
    const [row] = await tx.select({ kind: people.kind }).from(people).where(eq(people.id, personId));
    if (row?.kind !== "volunteer") return false;
    return erase(tx, personId, ctx.caller, "admin");
  });
}

// ---- a volunteer's own data (PRV-4) -------------------------------------------

export type OwnData = {
  exportedAt: string;
  profile: Omit<Person, "id" | "kind" | "role" | "status" | "createdAt"> & { id: string; createdAt: string };
  emailPreferences: { announcements: boolean; thankYous: boolean };
  consents: { noticeVersion: number; method: string; at: string }[];
  signups: { event: string; role: string; startsAt: string; endsAt: string; status: string; hours: number | null }[];
  programmes: { programme: string; days: string[]; status: string; joinedAt: string; leftAt: string | null }[];
  sessions: { programme: string; startsAt: string; endsAt: string; status: string; hours: number | null }[];
  certificates: { number: string; activity: string; from: string; to: string; hours: number; sessions: number | null; sent: boolean; valid: boolean }[];
  feedback: { for: string; rating: string; comment: string | null; at: string }[];
};

/** PRV-4: everything held about the volunteer, as JSON (CSV comes later). */
export async function exportOwnData(ctx: DataContext): Promise<OwnData> {
  if (ctx.caller.kind !== "person" || ctx.caller.role !== "volunteer") throw new ForbiddenError();
  const personId = ctx.caller.personId;
  const { db, keys } = resolve(ctx);
  const [row] = await db.select().from(people).where(eq(people.id, personId));
  if (!row) throw new ForbiddenError();
  const p = decryptPerson(await loadDataKey(db, keys, personId), row);
  const consentRows = await db.select().from(consents).where(eq(consents.personId, personId)).orderBy(asc(consents.at));
  const signupRows = await db
    .select({ s: eventSignups, event: events.title, startsAt: events.startsAt, endsAt: events.endsAt, role: eventRoles.name })
    .from(eventSignups)
    .innerJoin(events, eq(events.id, eventSignups.eventId))
    .innerJoin(eventRoles, eq(eventRoles.id, eventSignups.roleId))
    .where(eq(eventSignups.personId, personId))
    .orderBy(asc(events.startsAt));
  const memberships = await db
    .select({ m: programmeMembers, title: programmes.title })
    .from(programmeMembers)
    .innerJoin(programmes, eq(programmes.id, programmeMembers.programmeId))
    .where(eq(programmeMembers.personId, personId))
    .orderBy(asc(programmeMembers.joinedAt));
  const attendance = await db
    .select({ a: sessionAttendance, s: programmeSessions, title: programmes.title })
    .from(sessionAttendance)
    .innerJoin(programmeSessions, eq(programmeSessions.id, sessionAttendance.sessionId))
    .innerJoin(programmes, eq(programmes.id, programmeSessions.programmeId))
    .where(eq(sessionAttendance.personId, personId))
    .orderBy(asc(programmeSessions.startsAt));
  const certificateRows = await db.select().from(certificates).where(eq(certificates.personId, personId)).orderBy(asc(certificates.fromDate));
  await appendAudit(db, ctx.caller, "export.self", "person", personId, { records: 1 });
  return {
    exportedAt: new Date().toISOString(),
    profile: {
      id: p.id,
      email: p.email,
      fullName: p.fullName,
      preferredName: p.preferredName,
      phone: p.phone,
      address: p.address,
      dateOfBirth: p.dateOfBirth,
      emergencyContacts: p.emergencyContacts,
      healthNotes: p.healthNotes,
      languagesSpoken: p.languagesSpoken,
      skills: p.skills,
      availability: p.availability,
      createdAt: p.createdAt.toISOString(),
    },
    emailPreferences: { announcements: !row.announcementsOptOut, thankYous: !row.thankYousOptOut },
    consents: consentRows.map((c) => ({ noticeVersion: c.noticeVersion, method: c.method, at: c.at.toISOString() })),
    signups: signupRows.map((r) => ({
      event: r.event,
      role: r.role,
      startsAt: r.startsAt.toISOString(),
      endsAt: r.endsAt.toISOString(),
      status: r.s.status,
      hours: r.s.minutes === null ? null : r.s.minutes / 60,
    })),
    programmes: memberships.map((r) => ({ programme: r.title, days: r.m.days, status: r.m.status, joinedAt: r.m.joinedAt.toISOString(), leftAt: r.m.leftAt?.toISOString() ?? null })),
    sessions: attendance.map((r) => ({
      programme: r.title,
      startsAt: r.s.startsAt.toISOString(),
      endsAt: r.s.endsAt.toISOString(),
      status: r.a.status,
      hours: r.a.minutes === null ? null : r.a.minutes / 60,
    })),
    // ENG-3: the ratings and comments they gave.
    feedback: await ownFeedback(db, keys, personId),
    // CRT-6: what each certificate says; the name on it is the profile's.
    certificates: certificateRows.map((c) => ({
      number: c.number,
      activity: c.activity,
      from: c.fromDate,
      to: c.toDate,
      hours: c.minutes / 60,
      sessions: c.sessions,
      sent: Boolean(c.sentAt),
      valid: !c.revokedAt,
    })),
  };
}

// ---- the team's view of volunteers (PRV-5, STF-3, ACC-7) ---------------------

export type VolunteerSummary = { id: string; name: string; email: string; status: string; lastActiveAt: Date | null };

/** Volunteers, searched by name or email. Names are encrypted, so the search runs here, not in SQL. */
export async function listVolunteers(ctx: DataContext, options: { query?: string; page?: number } = {}) {
  requirePermission(ctx.caller, "volunteers.read");
  const { db, keys } = resolve(ctx);
  // Only the columns the list shows: every other field stays encrypted (QLT-3).
  const rows = await db
    .select({ id: people.id, status: people.status, email: people.email, fullName: people.fullName, preferredName: people.preferredName, lastActiveAt: people.lastActiveAt })
    .from(people)
    .where(and(eq(people.kind, "volunteer"), eq(people.status, "active")))
    .limit(20_000);
  const dataKeys = await loadDataKeys(db, keys, rows.map((r) => r.id));
  const q = options.query?.trim().toLowerCase();
  const all: VolunteerSummary[] = [];
  for (const row of rows) {
    const key = dataKeys.get(row.id);
    if (!key) continue;
    const fullName = decryptField(key, personRef("full_name", row.id), row.fullName);
    const preferred = decryptOptional(key, personRef("preferred_name", row.id), row.preferredName);
    const email = decryptField(key, personRef("email", row.id), row.email);
    const name = preferred ? `${fullName} (${preferred})` : fullName;
    if (q && !name.toLowerCase().includes(q) && !email.toLowerCase().includes(q)) continue;
    all.push({ id: row.id, name, email, status: row.status, lastActiveAt: row.lastActiveAt });
  }
  all.sort((a, b) => a.name.localeCompare(b.name));
  const page = Math.max(1, options.page ?? 1);
  const shown = all.slice((page - 1) * 50, page * 50); // ACC-5
  await appendAudit(db, ctx.caller, "volunteers.list", undefined, undefined, { records: shown.length });
  return { volunteers: shown, total: all.length, hasMore: page * 50 < all.length, page };
}

export async function getVolunteer(ctx: DataContext, personId: string): Promise<Person | null> {
  requirePermission(ctx.caller, "volunteers.read");
  if (!z.uuid().safeParse(personId).success) return null;
  const { db, keys } = resolve(ctx);
  const [row] = await db.select().from(people).where(and(eq(people.id, personId), eq(people.kind, "volunteer")));
  if (!row) return null;
  await appendAudit(db, ctx.caller, "person.view", "person", personId, { records: 1 });
  return decryptPerson(await loadDataKey(db, keys, personId), row);
}

/** PRV-5: the team corrects a volunteer's record; the correction is logged. */
export async function correctVolunteer(ctx: DataContext, personId: string, raw: Record<string, unknown>): Promise<{ invalid: Record<string, string> } | null> {
  requirePermission(ctx.caller, "volunteers.edit");
  const { db, keys } = resolve(ctx);
  const [config] = await db.select().from(settings).where(eq(settings.id, 1));
  const parsed = profileSchema(config!.profileFields, config!.skillTags).safeParse(raw);
  if (!parsed.success) return { invalid: fieldErrors(parsed.error) };
  await db.transaction(async (tx) => {
    const key = await loadDataKey(tx, keys, personId);
    await tx.update(people).set(encryptProfile(key, personId, parsed.data)).where(and(eq(people.id, personId), eq(people.kind, "volunteer")));
    await appendAudit(tx, ctx.caller, "person.correct", "person", personId, { records: 1 });
  });
  return null;
}

/** ACC-7: every volunteer's data, for admins after a fresh code. Logged, and every admin is alerted. */
export async function exportAllVolunteers(ctx: DataContext) {
  requirePermission(ctx.caller, "volunteers.export");
  const { db, keys } = resolve(ctx);
  const rows = await db.select().from(people).where(eq(people.kind, "volunteer")).limit(50_000);
  const dataKeys = await loadDataKeys(db, keys, rows.map((r) => r.id));
  const out = [];
  for (const row of rows) {
    const key = dataKeys.get(row.id);
    if (!key) continue;
    const p = decryptPerson(key, row);
    out.push({ ...p, createdAt: p.createdAt.toISOString(), lastActiveAt: row.lastActiveAt?.toISOString() ?? null });
  }
  await appendAudit(db, ctx.caller, "export.bulk", "people", String(out.length), { records: out.length });
  return { exportedAt: new Date().toISOString(), volunteers: out };
}

// ---- retention (PRV-7) ------------------------------------------------------

export const RETENTION_WARNING_DAYS = 30;

/**
 * Daily: volunteers inactive for the retention period, less 30 days, are
 * emailed; those still inactive 30 days after the warning are erased.
 * Signing in counts as activity and withdraws the warning.
 */
export async function applyRetention(db: Database, keys: KeyRing, origin: string): Promise<{ warned: number; erased: number }> {
  const [config] = await db.select({ months: settings.retentionMonths }).from(settings).where(eq(settings.id, 1));
  const months = config?.months ?? 24;
  const lastActive = sql`coalesce(${people.lastActiveAt}, ${people.createdAt})`;
  const warnBefore = sql`now() - make_interval(months => ${months}) + make_interval(days => ${RETENTION_WARNING_DAYS})`;

  const toWarn = await db
    .select({ id: people.id })
    .from(people)
    .where(and(eq(people.kind, "volunteer"), eq(people.status, "active"), isNull(people.retentionWarnedAt), lt(lastActive, warnBefore)))
    .limit(1000);
  for (const { id } of toWarn) {
    await db.transaction(async (tx) => {
      await queueEmail(tx, keys, id, "retention-warning", { months, link: `${origin}/sign-in` });
      await tx.update(people).set({ retentionWarnedAt: new Date() }).where(eq(people.id, id));
    });
  }

  const toErase = await db
    .select({ id: people.id })
    .from(people)
    .where(
      and(
        eq(people.kind, "volunteer"),
        isNotNull(people.retentionWarnedAt),
        lt(people.retentionWarnedAt, sql`now() - make_interval(days => ${RETENTION_WARNING_DAYS})`),
        lt(lastActive, sql`now() - make_interval(months => ${months})`),
      ),
    )
    .limit(1000);
  let erased = 0;
  for (const { id } of toErase) {
    if (await db.transaction((tx) => erase(tx, id, null, "retention"))) erased++;
  }
  return { warned: toWarn.length, erased };
}

// ---- for the audit screen (PRV-8) ---------------------------------------------

/** Names for the accounts in audit entries. Erased people have none. */
export async function namesFor(ctx: DataContext, ids: string[]): Promise<Map<string, string>> {
  requirePermission(ctx.caller, "audit.read");
  const { db, keys } = resolve(ctx);
  const unique = [...new Set(ids.filter((id) => z.uuid().safeParse(id).success))];
  const out = new Map<string, string>();
  if (!unique.length) return out;
  const rows = await db.select().from(people).where(inArray(people.id, unique));
  const dataKeys = await loadDataKeys(db, keys, rows.map((r) => r.id));
  for (const row of rows) {
    const key = dataKeys.get(row.id);
    if (key) out.set(row.id, decryptPerson(key, row).fullName);
  }
  // Records that aren't people: events and sessions by title and day, programmes by title,
  // certificates by what they're for, roles with their event. Titles aren't personal data.
  const rest = unique.filter((id) => !out.has(id));
  if (!rest.length) return out;
  const day = (at: Date, timeZone: string) => new Intl.DateTimeFormat("en-GB", { timeZone, day: "numeric", month: "short", year: "numeric" }).format(at);
  const [evs, progs, sessions, certs, roles] = await Promise.all([
    db.select({ id: events.id, title: events.title, startsAt: events.startsAt, timeZone: events.timeZone }).from(events).where(inArray(events.id, rest)),
    db.select({ id: programmes.id, title: programmes.title }).from(programmes).where(inArray(programmes.id, rest)),
    db
      .select({ id: programmeSessions.id, title: programmes.title, startsAt: programmeSessions.startsAt, timeZone: programmes.timeZone })
      .from(programmeSessions)
      .innerJoin(programmes, eq(programmes.id, programmeSessions.programmeId))
      .where(inArray(programmeSessions.id, rest)),
    db
      .select({ id: certificates.id, event: events.title, programme: programmes.title })
      .from(certificates)
      .leftJoin(events, eq(events.id, certificates.eventId))
      .leftJoin(programmes, eq(programmes.id, certificates.programmeId))
      .where(inArray(certificates.id, rest)),
    db
      .select({ id: eventRoles.id, name: eventRoles.name, event: events.title })
      .from(eventRoles)
      .innerJoin(events, eq(events.id, eventRoles.eventId))
      .where(inArray(eventRoles.id, rest)),
  ]);
  for (const e of evs) out.set(e.id, `${e.title}, ${day(e.startsAt, e.timeZone)}`);
  for (const p of progs) out.set(p.id, p.title);
  for (const x of sessions) out.set(x.id, `${x.title}, ${day(x.startsAt, x.timeZone)}`);
  for (const c of certs) if (c.event ?? c.programme) out.set(c.id, (c.event ?? c.programme)!);
  for (const r of roles) out.set(r.id, `${r.name}, ${r.event}`);
  return out;
}

/** The account with an email address, for filtering the audit log by it. */
export async function accountByEmail(ctx: DataContext, email: string): Promise<string | null> {
  requirePermission(ctx.caller, "audit.read");
  const { db, keys } = resolve(ctx);
  const [row] = await db.select({ id: people.id }).from(people).where(eq(people.emailIndex, emailIndex(keys, email)));
  return row?.id ?? null;
}
