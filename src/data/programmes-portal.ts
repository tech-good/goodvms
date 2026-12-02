import { and, asc, eq, gt, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { ForbiddenError, type Caller } from "@/access/roles";
import { weekdayOf, type Weekday } from "@/domain/recurrence";
import { appendAudit } from "./audit";
import { resolve, resolveDb, type DataContext } from "./context";
import { choosableDays, enrol, leave, type JoinOutcome } from "./members";
import { PAGE_SIZE, programmePath, scheduleText, type ProgrammeRow, type SessionRow } from "./programmes";
import { programmeMembers, programmes, programmeSessions } from "./schema";

// Programmes on the public portal (PRG-4, PUB-1 to PUB-6, PUB-11, PUB-15)
// and volunteers joining and leaving them (SGN-6, PRG-7). Nothing here
// shows personal data; members are only counted.

/** Volunteers-only programmes are shown to signed-in people only (PUB-6). */
function canSee(caller: Caller, p: Pick<ProgrammeRow, "visibility">) {
  return p.visibility === "public" || caller.kind === "person";
}

const UPCOMING = (now: Date) =>
  sql`EXISTS (SELECT 1 FROM programme_sessions s WHERE s.programme_id = ${programmes.id} AND s.status = 'scheduled' AND s.ends_at > ${now})`;

export type PortalSession = Pick<SessionRow, "id" | "startsAt" | "endsAt" | "occurrence"> & { place: string };

export type PortalProgramme = Omit<ProgrammeRow, "createdBy"> & {
  scheduleText: string;
  path: string;
  next: PortalSession[];
  members: number;
  full: boolean;
  /** PUB-15: no sessions to come. */
  ended: boolean;
  /** PRG-7: the days a member may choose, for a weekly programme with several. */
  days: Weekday[];
  /** The caller's own membership, if they're a volunteer who is a member. */
  mine: { memberId: string; days: Weekday[] } | null;
};

async function nextSessions(db: ReturnType<typeof resolveDb>, ids: string[], perProgramme: number) {
  const out = new Map<string, PortalSession[]>();
  if (!ids.length) return out;
  const rows = await db
    .select({ s: programmeSessions, location: programmes.location })
    .from(programmeSessions)
    .innerJoin(programmes, eq(programmes.id, programmeSessions.programmeId))
    .where(
      and(
        inArray(programmeSessions.programmeId, ids),
        eq(programmeSessions.status, "scheduled"),
        gt(programmeSessions.endsAt, new Date()),
        sql`(SELECT count(*) FROM programme_sessions e WHERE e.programme_id = ${programmeSessions.programmeId} AND e.status = 'scheduled' AND e.ends_at > now() AND e.starts_at < ${programmeSessions.startsAt}) < ${perProgramme}`,
      ),
    )
    .orderBy(asc(programmeSessions.startsAt));
  for (const { s, location } of rows) {
    out.set(s.programmeId, [...(out.get(s.programmeId) ?? []), { id: s.id, startsAt: s.startsAt, endsAt: s.endsAt, occurrence: s.occurrence, place: s.location ?? location }]);
  }
  return out;
}

async function memberCounts(db: ReturnType<typeof resolveDb>, ids: string[]) {
  if (!ids.length) return new Map<string, number>();
  const rows = await db
    .select({ id: programmeMembers.programmeId, n: sql<number>`count(*)::int` })
    .from(programmeMembers)
    .where(and(inArray(programmeMembers.programmeId, ids), eq(programmeMembers.status, "member")))
    .groupBy(programmeMembers.programmeId);
  return new Map(rows.map((r) => [r.id, r.n]));
}

function toPortal(p: ProgrammeRow, next: PortalSession[], members: number, mine: PortalProgramme["mine"]): PortalProgramme {
  const { createdBy: _hidden, ...rest } = p;
  void _hidden;
  return {
    ...rest,
    scheduleText: scheduleText(p),
    path: programmePath(p),
    next,
    members,
    full: p.memberLimit !== null && members >= p.memberLimit,
    ended: p.status === "cancelled" || next.length === 0,
    days: choosableDays(p),
    mine,
  };
}

export type ProgrammeFilter = { tag?: string; page?: number };

/** PRG-4, PUB-1, PUB-2: current programmes the caller may see, with their next sessions. */
export async function listPortalProgrammes(ctx: Pick<DataContext, "caller" | "db">, filter: ProgrammeFilter = {}) {
  const db = resolveDb(ctx);
  const page = Math.max(1, Math.min(filter.page ?? 1, 500));
  const conditions = [eq(programmes.status, "active"), UPCOMING(new Date())];
  if (ctx.caller.kind !== "person") conditions.push(eq(programmes.visibility, "public"));
  if (filter.tag) conditions.push(sql`${filter.tag} = ANY(${programmes.tags})`);
  const rows = await db
    .select()
    .from(programmes)
    .where(and(...conditions))
    .orderBy(asc(programmes.title))
    .limit(PAGE_SIZE + 1)
    .offset((page - 1) * PAGE_SIZE);
  const ids = rows.slice(0, PAGE_SIZE).map((p) => p.id);
  const [next, counts] = await Promise.all([nextSessions(db, ids, 3), memberCounts(db, ids)]);
  return { programmes: rows.slice(0, PAGE_SIZE).map((p) => toPortal(p, next.get(p.id) ?? [], counts.get(p.id) ?? 0, null)), hasMore: rows.length > PAGE_SIZE, page };
}

/** PRG-4, PUB-15: one programme's page, if the caller may see it, with its next sessions. */
export async function getPortalProgramme(ctx: Pick<DataContext, "caller" | "db">, id: string): Promise<PortalProgramme | null> {
  if (!z.uuid().safeParse(id).success) return null;
  const db = resolveDb(ctx);
  const [p] = await db.select().from(programmes).where(eq(programmes.id, id));
  if (!p || !canSee(ctx.caller, p)) return null;
  const [next, counts] = await Promise.all([nextSessions(db, [id], 6), memberCounts(db, [id])]);
  let mine: PortalProgramme["mine"] = null;
  if (ctx.caller.kind === "person" && ctx.caller.role === "volunteer") {
    const [row] = await db
      .select({ id: programmeMembers.id, days: programmeMembers.days })
      .from(programmeMembers)
      .where(and(eq(programmeMembers.programmeId, id), eq(programmeMembers.personId, ctx.caller.personId), eq(programmeMembers.status, "member")));
    mine = row ? { memberId: row.id, days: row.days as Weekday[] } : null;
  }
  return toPortal(p, next.get(id) ?? [], counts.get(id) ?? 0, mine);
}

/** PUB-11: public programmes with sessions to come. */
export async function sitemapProgrammes(ctx: Pick<DataContext, "db"> = {}) {
  const db = resolveDb(ctx);
  return db
    .select({ id: programmes.id, title: programmes.title, updatedAt: programmes.updatedAt })
    .from(programmes)
    .where(and(eq(programmes.status, "active"), eq(programmes.visibility, "public"), UPCOMING(new Date())))
    .orderBy(asc(programmes.title))
    .limit(5000);
}

/** The tags of current programmes the caller may see, for the filter. */
export async function programmeTags(ctx: Pick<DataContext, "caller" | "db">): Promise<string[]> {
  const db = resolveDb(ctx);
  const rows = await db
    .selectDistinct({ tag: sql<string>`unnest(${programmes.tags})` })
    .from(programmes)
    .where(and(eq(programmes.status, "active"), UPCOMING(new Date()), ...(ctx.caller.kind === "person" ? [] : [eq(programmes.visibility, "public")])));
  return rows.map((r) => r.tag).sort((a, b) => a.localeCompare(b));
}

/** For the sign-in page's "you're joining" line (PUB-4). */
export async function programmeSummary(ctx: Pick<DataContext, "caller" | "db">, id: string) {
  if (!z.uuid().safeParse(id).success) return null;
  const db = resolveDb(ctx);
  const [p] = await db.select().from(programmes).where(eq(programmes.id, id));
  if (!p || !canSee(ctx.caller, p)) return null;
  return { title: p.title, path: programmePath(p) };
}

// ---- a volunteer joins or leaves (SGN-6, SGN-3, PRG-7) -----------------------

function volunteerId(caller: Caller) {
  if (caller.kind !== "person" || caller.role !== "volunteer") throw new ForbiddenError();
  return caller.personId;
}

export type JoinResult = { outcome: JoinOutcome | "ended"; path?: string };

/** SGN-6: a volunteer joins, for every session or the days they choose. Joining signs them up for no event. */
export async function joinProgramme(ctx: DataContext, programmeId: string, days: Weekday[], origin: string): Promise<JoinResult> {
  const personId = volunteerId(ctx.caller);
  if (!z.uuid().safeParse(programmeId).success) return { outcome: "not-found" };
  const { db, keys } = resolve(ctx);
  return db.transaction(async (tx) => {
    const [p] = await tx.select().from(programmes).where(eq(programmes.id, programmeId));
    if (!p || !canSee(ctx.caller, p)) return { outcome: "not-found" as const };
    const path = programmePath(p);
    const [upcoming] = await tx
      .select({ id: programmeSessions.id })
      .from(programmeSessions)
      .where(and(eq(programmeSessions.programmeId, programmeId), eq(programmeSessions.status, "scheduled"), gt(programmeSessions.endsAt, new Date())))
      .limit(1);
    if (p.status !== "active" || !upcoming) return { outcome: "ended" as const, path };
    const outcome = await enrol(tx, keys, programmeId, personId, days, origin);
    if (outcome === "joined") await appendAudit(tx, personId, "programme.join", "programme", programmeId);
    return { outcome, path };
  });
}

/** SGN-6: a volunteer leaves; they're emailed (SGN-3). */
export async function leaveProgramme(ctx: DataContext, programmeId: string, origin: string): Promise<{ left: boolean; path?: string }> {
  const personId = volunteerId(ctx.caller);
  if (!z.uuid().safeParse(programmeId).success) return { left: false };
  const { db, keys } = resolve(ctx);
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ id: programmeMembers.id, p: programmes })
      .from(programmeMembers)
      .innerJoin(programmes, eq(programmes.id, programmeMembers.programmeId))
      .where(and(eq(programmeMembers.programmeId, programmeId), eq(programmeMembers.personId, personId), eq(programmeMembers.status, "member")));
    if (!row) return { left: false };
    await leave(tx, keys, row.id, origin);
    await appendAudit(tx, personId, "programme.leave", "programme", programmeId);
    return { left: true, path: programmePath(row.p) };
  });
}

/** PRG-7: a member changes which of the programme's days they come. */
export async function setMyDays(ctx: DataContext, programmeId: string, days: Weekday[]): Promise<"saved" | "not-member" | "no-days"> {
  const personId = volunteerId(ctx.caller);
  if (!z.uuid().safeParse(programmeId).success) return "not-member";
  const db = resolveDb(ctx);
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ m: programmeMembers, p: programmes })
      .from(programmeMembers)
      .innerJoin(programmes, eq(programmes.id, programmeMembers.programmeId))
      .where(and(eq(programmeMembers.programmeId, programmeId), eq(programmeMembers.personId, personId), eq(programmeMembers.status, "member")))
      .for("update", { of: programmeMembers });
    if (!row) return "not-member";
    const choosable = choosableDays(row.p);
    const chosen = [...new Set(days)].filter((d) => choosable.includes(d));
    if (choosable.length && !chosen.length) return "no-days";
    await tx.update(programmeMembers).set({ days: chosen.length === choosable.length ? [] : chosen }).where(eq(programmeMembers.id, row.m.id));
    await appendAudit(tx, personId, "programme.days", "programme", programmeId);
    return "saved";
  });
}

// ---- a volunteer's own programmes (VOL-7) ------------------------------------

export type MyProgramme = { id: string; title: string; path: string; scheduleText: string; days: Weekday[]; next: PortalSession | null; status: "active" | "cancelled" };

export async function myProgrammes(ctx: DataContext): Promise<MyProgramme[]> {
  const personId = volunteerId(ctx.caller);
  const db = resolveDb(ctx);
  const rows = await db
    .select({ m: programmeMembers, p: programmes })
    .from(programmeMembers)
    .innerJoin(programmes, eq(programmes.id, programmeMembers.programmeId))
    .where(and(eq(programmeMembers.personId, personId), eq(programmeMembers.status, "member")))
    .orderBy(asc(programmes.title));
  // The next session on one of their days.
  const next = await nextSessions(db, rows.map((r) => r.p.id), 14);
  return rows.map(({ m, p }) => {
    const days = m.days as Weekday[];
    const theirs = (next.get(p.id) ?? []).find((s) => !days.length || days.includes(weekdayOf(s.occurrence))) ?? null;
    return { id: p.id, title: p.title, path: programmePath(p), scheduleText: scheduleText(p), days, next: theirs, status: p.status };
  });
}
