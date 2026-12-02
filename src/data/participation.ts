import { and, asc, desc, eq, gte, inArray, lt, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { requirePermission } from "@/access/policies";
import { ForbiddenError, type Caller } from "@/access/roles";
import { emailIndex } from "@/crypto/blind-index";
import { decryptOptional, encryptOptional } from "@/crypto/envelope";
import { describeTime, eventPath, minutesBetween } from "@/domain/events";
import { appendAudit } from "./audit";
import { resolve, resolveDb, type DataContext } from "./context";
import { HOLDS_PLACE } from "./events";
import { loadDataKey, loadDataKeys } from "./keys";
import { queueEmail } from "./outbox";
import { decryptPerson } from "./people";
import { programmePath } from "./programmes";
import {
  certificates,
  eventRoles,
  events,
  eventSignups,
  people,
  programmeMembers,
  programmes,
  programmeSessions,
  sessionAttendance,
  settings,
  type SignupStatus,
} from "./schema";

// Taking part: cancelling (SGN-2), rosters (SGN-5), attendance and hours
// (HRS-1 to HRS-5), and a volunteer's own sign-ups and hours (VOL-7,
// HRS-3). Hours belong to sign-ups, which link to people by random ID only.

const signupReason = (id: string) => ({
  table: "event_signups",
  column: "adjustment_reason",
  rowId: id,
});

function volunteerId(caller: Caller) {
  if (caller.kind !== "person" || caller.role !== "volunteer")
    throw new ForbiddenError();
  return caller.personId;
}

// ---- a volunteer's own (VOL-7, SGN-2, HRS-3) --------------------------------

export type MySignup = {
  id: string;
  status: SignupStatus;
  role: string;
  event: {
    id: string;
    title: string;
    startsAt: Date;
    endsAt: Date;
    timeZone: string;
    location: string;
    status: "scheduled" | "cancelled";
    path: string;
  };
  minutes: number | null;
  /** SGN-2: whether the volunteer can still cancel it themselves. */
  canCancel: boolean;
};

async function cutoffHours(db: ReturnType<typeof resolveDb>) {
  const [row] = await db
    .select({ h: settings.cancellationCutoffHours })
    .from(settings)
    .where(eq(settings.id, 1));
  return row?.h ?? 24;
}

/** HRS-3: a programme session the volunteer was marked at. */
export type MySession = {
  id: string;
  programme: string;
  path: string;
  startsAt: Date;
  endsAt: Date;
  timeZone: string;
  status: "attended" | "absent";
  minutes: number | null;
};

/** PRV-5: what a volunteer has done and will do, beside their record, for the team. */
export async function volunteerActivity(ctx: DataContext, personId: string) {
  requirePermission(ctx.caller, "volunteers.read");
  const db = resolveDb(ctx);
  const [activity, memberships, issued] = await Promise.all([
    activityOf(db, personId),
    db
      .select({ id: programmes.id, title: programmes.title })
      .from(programmeMembers)
      .innerJoin(programmes, eq(programmes.id, programmeMembers.programmeId))
      .where(
        and(
          eq(programmeMembers.personId, personId),
          eq(programmeMembers.status, "member"),
        ),
      )
      .orderBy(asc(programmes.title)),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(certificates)
      .where(
        and(
          eq(certificates.personId, personId),
          sql`${certificates.revokedAt} IS NULL`,
        ),
      ),
  ]);
  const lastCame =
    [
      ...activity.past
        .filter((s) => s.status === "attended")
        .map((s) => s.event.startsAt),
      ...activity.sessions
        .filter((s) => s.status === "attended")
        .map((s) => s.startsAt),
    ].sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
  return {
    ...activity,
    programmes: memberships,
    certificates: issued[0]?.n ?? 0,
    lastCame,
  };
}

export async function mySignups(ctx: DataContext): Promise<{
  upcoming: MySignup[];
  past: MySignup[];
  sessions: MySession[];
  totalMinutes: number;
  cutoffHours: number;
}> {
  return activityOf(resolveDb(ctx), volunteerId(ctx.caller));
}

/** A volunteer's sign-ups, sessions and hours: theirs (VOL-7), or for the team (PRV-5). */
async function activityOf(db: ReturnType<typeof resolveDb>, personId: string) {
  const cutoff = await cutoffHours(db);
  const rows = await db
    .select({ signup: eventSignups, role: eventRoles.name, event: events })
    .from(eventSignups)
    .innerJoin(eventRoles, eq(eventRoles.id, eventSignups.roleId))
    .innerJoin(events, eq(events.id, eventSignups.eventId))
    .where(
      and(
        eq(eventSignups.personId, personId),
        ne(eventSignups.status, "cancelled"),
      ),
    )
    .orderBy(desc(events.startsAt))
    .limit(500);
  const sessionRows = await db
    .select({ a: sessionAttendance, s: programmeSessions, p: programmes })
    .from(sessionAttendance)
    .innerJoin(
      programmeSessions,
      eq(programmeSessions.id, sessionAttendance.sessionId),
    )
    .innerJoin(programmes, eq(programmes.id, programmeSessions.programmeId))
    .where(eq(sessionAttendance.personId, personId))
    .orderBy(desc(programmeSessions.startsAt))
    .limit(500);
  const sessions = sessionRows.map(({ a, s, p }): MySession => ({
    id: a.id,
    programme: p.title,
    path: programmePath(p),
    startsAt: s.startsAt,
    endsAt: s.endsAt,
    timeZone: p.timeZone,
    status: a.status,
    minutes: a.minutes,
  }));
  const now = Date.now();
  const all = rows.map(({ signup, role, event }): MySignup => ({
    id: signup.id,
    status: signup.status,
    role,
    event: {
      id: event.id,
      title: event.title,
      startsAt: event.startsAt,
      endsAt: event.endsAt,
      timeZone: event.timeZone,
      location: event.location,
      status: event.status,
      path: eventPath(event),
    },
    minutes: signup.minutes,
    canCancel:
      signup.status === "signed-up" &&
      event.status === "scheduled" &&
      event.startsAt.getTime() - now > cutoff * 3_600_000,
  }));
  return {
    upcoming: all.filter((s) => s.event.endsAt.getTime() > now).reverse(),
    past: all.filter((s) => s.event.endsAt.getTime() <= now),
    sessions,
    totalMinutes:
      all.reduce(
        (n, s) => n + (s.status === "attended" ? (s.minutes ?? 0) : 0),
        0,
      ) +
      sessions.reduce(
        (n, s) => n + (s.status === "attended" ? (s.minutes ?? 0) : 0),
        0,
      ),
    cutoffHours: cutoff,
  };
}

export type CancelOutcome = "cancelled" | "too-late" | "not-found";

/** SGN-2, SGN-3: a volunteer cancels before the cut-off, and is emailed. After it they ask staff. */
export async function cancelOwnSignup(
  ctx: DataContext,
  signupId: string,
  origin: string,
): Promise<CancelOutcome> {
  const personId = volunteerId(ctx.caller);
  if (!z.uuid().safeParse(signupId).success) return "not-found";
  const { db, keys } = resolve(ctx);
  const cutoff = await cutoffHours(db);
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ signup: eventSignups, event: events, role: eventRoles.name })
      .from(eventSignups)
      .innerJoin(events, eq(events.id, eventSignups.eventId))
      .innerJoin(eventRoles, eq(eventRoles.id, eventSignups.roleId))
      .where(
        and(
          eq(eventSignups.id, signupId),
          eq(eventSignups.personId, personId),
          eq(eventSignups.status, "signed-up"),
        ),
      )
      .for("update", { of: eventSignups });
    if (!row) return "not-found";
    if (row.event.startsAt.getTime() - Date.now() <= cutoff * 3_600_000)
      return "too-late";
    await tx
      .update(eventSignups)
      .set({ status: "cancelled", cancelledAt: new Date() })
      .where(eq(eventSignups.id, signupId));
    await queueEmail(tx, keys, personId, "signup-cancelled", {
      event: row.event.title,
      role: row.role,
      when: describeTime(
        row.event.startsAt,
        row.event.endsAt,
        row.event.timeZone,
      ),
      link: origin + eventPath(row.event),
    });
    await appendAudit(
      tx,
      personId,
      "event.cancel-sign-up",
      "event",
      row.event.id,
    );
    return "cancelled";
  });
}

// ---- rosters (SGN-5, STF-3) -------------------------------------------------

/** STF-3, default visibility (assumed): admins and staff see contact, emergency and health details; viewers names only. */
export function rosterFieldsFor(caller: Caller) {
  const full =
    caller.kind === "system" ||
    (caller.kind === "person" &&
      (caller.role === "admin" || caller.role === "staff"));
  return { contact: full, emergency: full, health: full };
}

export type RosterEntry = {
  signupId: string;
  status: SignupStatus;
  minutes: number | null;
  adjustmentReason: string | null;
  name: string;
  email?: string;
  phone?: string | null;
  emergencyContacts?: { name: string; phone: string }[];
  healthNotes?: string | null;
};

export type Roster = {
  event: {
    id: string;
    title: string;
    startsAt: Date;
    endsAt: Date;
    timeZone: string;
    status: "scheduled" | "cancelled";
    started: boolean;
    scheduledMinutes: number;
  };
  roles: {
    id: string;
    name: string;
    capacity: number;
    entries: RosterEntry[];
  }[];
};

/** The roster, by role. Reading it decrypts personal data, so it is audited (AUD-1). */
export async function getRoster(
  ctx: DataContext,
  eventId: string,
): Promise<Roster | null> {
  requirePermission(ctx.caller, "roster.read");
  if (!z.uuid().safeParse(eventId).success) return null;
  const { db, keys } = resolve(ctx);
  const [event] = await db.select().from(events).where(eq(events.id, eventId));
  if (!event) return null;
  const roles = await db
    .select()
    .from(eventRoles)
    .where(eq(eventRoles.eventId, eventId))
    .orderBy(asc(eventRoles.position), asc(eventRoles.createdAt));
  const rows = await db
    .select({ signup: eventSignups, person: people })
    .from(eventSignups)
    .innerJoin(people, eq(people.id, eventSignups.personId))
    .where(
      and(
        eq(eventSignups.eventId, eventId),
        ne(eventSignups.status, "cancelled"),
      ),
    )
    .orderBy(asc(eventSignups.createdAt));
  const show = rosterFieldsFor(ctx.caller);
  const entries = new Map<string, RosterEntry[]>();
  const dataKeys = await loadDataKeys(
    db,
    keys,
    rows.map((r) => r.person.id),
  );
  for (const { signup, person } of rows) {
    const key = dataKeys.get(person.id);
    if (!key) continue;
    const p = decryptPerson(key, person);
    const entry: RosterEntry = {
      signupId: signup.id,
      status: signup.status,
      minutes: signup.minutes,
      adjustmentReason: show.contact
        ? decryptOptional(key, signupReason(signup.id), signup.adjustmentReason)
        : null,
      name: p.preferredName ? `${p.fullName} (${p.preferredName})` : p.fullName,
      ...(show.contact ? { email: p.email, phone: p.phone } : {}),
      ...(show.emergency ? { emergencyContacts: p.emergencyContacts } : {}),
      ...(show.health ? { healthNotes: p.healthNotes } : {}),
    };
    entries.set(signup.roleId, [...(entries.get(signup.roleId) ?? []), entry]);
  }
  await appendAudit(db, ctx.caller, "roster.view", "event", eventId, {
    records: rows.length,
  });
  return {
    event: {
      id: event.id,
      title: event.title,
      startsAt: event.startsAt,
      endsAt: event.endsAt,
      timeZone: event.timeZone,
      status: event.status,
      started: event.startsAt <= new Date(),
      scheduledMinutes: minutesBetween(event.startsAt, event.endsAt),
    },
    roles: roles.map((r) => ({
      id: r.id,
      name: r.name,
      capacity: r.capacity,
      entries: entries.get(r.id) ?? [],
    })),
  };
}

export type AddOutcome =
  "added" | "no-volunteer" | "already" | "full" | "not-found";

/** SGN-5: staff add a volunteer by email address. The volunteer is emailed as if they had signed up. */
export async function addToRoster(
  ctx: DataContext,
  roleId: string,
  email: string,
  origin: string,
): Promise<AddOutcome> {
  requirePermission(ctx.caller, "roster.manage");
  if (!z.uuid().safeParse(roleId).success) return "not-found";
  const { db, keys } = resolve(ctx);
  return db.transaction(async (tx) => {
    const [role] = await tx
      .select()
      .from(eventRoles)
      .where(eq(eventRoles.id, roleId))
      .for("update");
    if (!role) return "not-found";
    const [event] = await tx
      .select()
      .from(events)
      .where(eq(events.id, role.eventId));
    if (!event || event.status !== "scheduled") return "not-found";
    const [person] = await tx
      .select({ id: people.id, kind: people.kind, status: people.status })
      .from(people)
      .where(eq(people.emailIndex, emailIndex(keys, email)));
    if (!person || person.kind !== "volunteer" || person.status !== "active")
      return "no-volunteer";
    const [existing] = await tx
      .select({ id: eventSignups.id })
      .from(eventSignups)
      .where(
        and(
          eq(eventSignups.eventId, event.id),
          eq(eventSignups.personId, person.id),
          ne(eventSignups.status, "cancelled"),
        ),
      );
    if (existing) return "already";
    const [taken] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(eventSignups)
      .where(
        and(
          eq(eventSignups.roleId, roleId),
          inArray(eventSignups.status, HOLDS_PLACE),
        ),
      );
    if ((taken?.n ?? 0) >= role.capacity) return "full";
    await tx
      .insert(eventSignups)
      .values({ eventId: event.id, roleId, personId: person.id });
    if (event.endsAt > new Date()) {
      await queueEmail(tx, keys, person.id, "signup-confirmed", {
        event: event.title,
        role: role.name,
        when: describeTime(event.startsAt, event.endsAt, event.timeZone),
        place: event.location,
        link: origin + eventPath(event),
      });
    }
    await appendAudit(tx, ctx.caller, "roster.add", "event", event.id);
    return "added";
  });
}

/** SGN-5: staff take a volunteer off the roster at any time. The volunteer is emailed. */
export async function removeFromRoster(
  ctx: DataContext,
  signupId: string,
  origin: string,
): Promise<boolean> {
  requirePermission(ctx.caller, "roster.manage");
  if (!z.uuid().safeParse(signupId).success) return false;
  const { db, keys } = resolve(ctx);
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ signup: eventSignups, event: events, role: eventRoles.name })
      .from(eventSignups)
      .innerJoin(events, eq(events.id, eventSignups.eventId))
      .innerJoin(eventRoles, eq(eventRoles.id, eventSignups.roleId))
      .where(
        and(
          eq(eventSignups.id, signupId),
          ne(eventSignups.status, "cancelled"),
        ),
      )
      .for("update", { of: eventSignups });
    if (!row) return false;
    await tx
      .update(eventSignups)
      .set({ status: "cancelled", cancelledAt: new Date(), minutes: null })
      .where(eq(eventSignups.id, signupId));
    if (row.signup.personId && row.event.endsAt > new Date()) {
      await queueEmail(tx, keys, row.signup.personId, "signup-cancelled", {
        event: row.event.title,
        role: row.role,
        when: describeTime(
          row.event.startsAt,
          row.event.endsAt,
          row.event.timeZone,
        ),
        link: origin + eventPath(row.event),
      });
    }
    await appendAudit(tx, ctx.caller, "roster.remove", "event", row.event.id);
    return true;
  });
}

// ---- attendance and hours (HRS-1, HRS-2) ----------------------------------

export type MarkOutcome = "marked" | "not-started" | "not-found";

/** HRS-1, HRS-2: once an event has started, staff mark each sign-up; attending records the event's length. */
export async function markAttendance(
  ctx: DataContext,
  signupId: string,
  status: "attended" | "no-show" | "late-cancellation" | "signed-up",
): Promise<MarkOutcome> {
  requirePermission(ctx.caller, "roster.manage");
  if (!z.uuid().safeParse(signupId).success) return "not-found";
  const db = resolveDb(ctx);
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ signup: eventSignups, event: events })
      .from(eventSignups)
      .innerJoin(events, eq(events.id, eventSignups.eventId))
      .where(
        and(
          eq(eventSignups.id, signupId),
          ne(eventSignups.status, "cancelled"),
        ),
      )
      .for("update", { of: eventSignups });
    if (!row) return "not-found";
    if (row.event.startsAt > new Date()) return "not-started";
    await tx
      .update(eventSignups)
      .set({
        status,
        minutes:
          status === "attended"
            ? minutesBetween(row.event.startsAt, row.event.endsAt)
            : null,
        adjustmentReason: null,
        markedBy: ctx.caller.kind === "person" ? ctx.caller.personId : null,
        markedAt: new Date(),
      })
      .where(eq(eventSignups.id, signupId));
    await appendAudit(
      tx,
      ctx.caller,
      `attendance.${status}`,
      "event",
      row.event.id,
    );
    return "marked";
  });
}

/** HRS-1: once an event has started, marks everyone not yet marked as attended, in one go. Returns how many. */
export async function markRestAttended(
  ctx: DataContext,
  eventId: string,
): Promise<number | "not-started" | "not-found"> {
  requirePermission(ctx.caller, "roster.manage");
  if (!z.uuid().safeParse(eventId).success) return "not-found";
  const db = resolveDb(ctx);
  return db.transaction(async (tx) => {
    const [event] = await tx
      .select()
      .from(events)
      .where(eq(events.id, eventId));
    if (!event) return "not-found";
    if (event.startsAt > new Date()) return "not-started";
    const marked = await tx
      .update(eventSignups)
      .set({
        status: "attended",
        minutes: minutesBetween(event.startsAt, event.endsAt),
        adjustmentReason: null,
        markedBy: ctx.caller.kind === "person" ? ctx.caller.personId : null,
        markedAt: new Date(),
      })
      .where(
        and(
          eq(eventSignups.eventId, eventId),
          eq(eventSignups.status, "signed-up"),
        ),
      )
      .returning({ id: eventSignups.id });
    if (marked.length)
      await appendAudit(
        tx,
        ctx.caller,
        "attendance.attended",
        "event",
        eventId,
      );
    return marked.length;
  });
}

/** HRS-2: staff adjust an attendee's hours, giving a reason that is kept, encrypted with the volunteer's key. */
export async function adjustHours(
  ctx: DataContext,
  signupId: string,
  minutes: number,
  reason: string,
): Promise<"saved" | "not-attended"> {
  requirePermission(ctx.caller, "roster.manage");
  const m = z.number().int().min(0).max(1440).parse(minutes);
  const why = z.string().trim().min(3).max(500).parse(reason);
  const { db, keys } = resolve(ctx);
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(eventSignups)
      .where(eq(eventSignups.id, signupId))
      .for("update");
    if (!row || row.status !== "attended" || !row.personId)
      return "not-attended";
    const key = await loadDataKey(tx, keys, row.personId);
    await tx
      .update(eventSignups)
      .set({
        minutes: m,
        adjustmentReason: encryptOptional(key, signupReason(signupId), why),
        markedBy: ctx.caller.kind === "person" ? ctx.caller.personId : null,
        markedAt: new Date(),
      })
      .where(eq(eventSignups.id, signupId));
    await appendAudit(
      tx,
      ctx.caller,
      "attendance.adjust",
      "event",
      row.eventId,
    );
    return "saved";
  });
}

// ---- reports (HRS-4, HRS-5) --------------------------------------------------

export type EventHours = {
  eventId: string;
  title: string;
  startsAt: Date;
  timeZone: string;
  attended: number;
  noShows: number;
  minutes: number;
};
export type MonthHours = {
  month: string;
  events: number;
  sessions: number;
  attended: number;
  volunteers: number;
  minutes: number;
};
export type ProgrammeHours = {
  programmeId: string;
  title: string;
  sessions: number;
  attended: number;
  absences: number;
  minutes: number;
};

/**
 * HRS-4: hours by event and by month, for every team role: they hold no
 * personal data. Erased volunteers' hours still count (HRS-5); "volunteers"
 * counts distinct people still on record, plus each erased attendance.
 */
export async function hoursReport(
  ctx: DataContext,
  range: { from: Date; to: Date },
) {
  requirePermission(ctx.caller, "reports.read");
  const db = resolveDb(ctx);
  const [tz] = await db
    .select({ tz: settings.timeZone })
    .from(settings)
    .where(eq(settings.id, 1));
  const timeZone = tz?.tz ?? "UTC";

  const byEvent = await db
    .select({
      eventId: events.id,
      title: events.title,
      startsAt: events.startsAt,
      timeZone: events.timeZone,
      attended: sql<number>`count(*) FILTER (WHERE ${eventSignups.status} = 'attended')::int`,
      noShows: sql<number>`count(*) FILTER (WHERE ${eventSignups.status} = 'no-show')::int`,
      minutes: sql<number>`coalesce(sum(${eventSignups.minutes}) FILTER (WHERE ${eventSignups.status} = 'attended'), 0)::int`,
    })
    .from(events)
    .innerJoin(eventSignups, eq(eventSignups.eventId, events.id))
    .where(
      and(
        gte(events.startsAt, range.from),
        lt(events.startsAt, range.to),
        inArray(eventSignups.status, ["attended", "no-show"]),
      ),
    )
    .groupBy(events.id)
    .orderBy(desc(events.startsAt));

  // Programme sessions in the range, by programme (HRS-4).
  const byProgramme = await db
    .select({
      programmeId: programmes.id,
      title: programmes.title,
      sessions: sql<number>`count(DISTINCT ${programmeSessions.id})::int`,
      attended: sql<number>`count(*) FILTER (WHERE ${sessionAttendance.status} = 'attended')::int`,
      absences: sql<number>`count(*) FILTER (WHERE ${sessionAttendance.status} = 'absent')::int`,
      minutes: sql<number>`coalesce(sum(${sessionAttendance.minutes}) FILTER (WHERE ${sessionAttendance.status} = 'attended'), 0)::int`,
    })
    .from(programmes)
    .innerJoin(
      programmeSessions,
      eq(programmeSessions.programmeId, programmes.id),
    )
    .innerJoin(
      sessionAttendance,
      eq(sessionAttendance.sessionId, programmeSessions.id),
    )
    .where(
      and(
        gte(programmeSessions.startsAt, range.from),
        lt(programmeSessions.startsAt, range.to),
      ),
    )
    .groupBy(programmes.id)
    .orderBy(asc(programmes.title));

  // Events and sessions together, by month in the organisation's time zone.
  // Erased volunteers' attendance still counts, each as one person (HRS-5).
  const byMonth = (
    await db.execute<MonthHours>(sql`
      WITH attended AS (
        SELECT e.starts_at AS at, 'e' AS kind, e.id AS what, s.person_id, s.minutes
          FROM ${eventSignups} s JOIN ${events} e ON e.id = s.event_id
         WHERE s.status = 'attended' AND s.minutes IS NOT NULL AND e.starts_at >= ${range.from} AND e.starts_at < ${range.to}
        UNION ALL
        SELECT ps.starts_at, 's', ps.id, a.person_id, a.minutes
          FROM ${sessionAttendance} a JOIN ${programmeSessions} ps ON ps.id = a.session_id
         WHERE a.status = 'attended' AND a.minutes IS NOT NULL AND ps.starts_at >= ${range.from} AND ps.starts_at < ${range.to}
      )
      SELECT to_char(at AT TIME ZONE ${timeZone}, 'YYYY-MM') AS month,
             (count(DISTINCT what) FILTER (WHERE kind = 'e'))::int AS events,
             (count(DISTINCT what) FILTER (WHERE kind = 's'))::int AS sessions,
             count(*)::int AS attended,
             (count(DISTINCT person_id) + count(*) FILTER (WHERE person_id IS NULL))::int AS volunteers,
             coalesce(sum(minutes), 0)::int AS minutes
        FROM attended GROUP BY 1 ORDER BY 1 DESC`)
  ).rows;

  return {
    byEvent: byEvent as EventHours[],
    byProgramme: byProgramme as ProgrammeHours[],
    byMonth,
    timeZone,
  };
}
