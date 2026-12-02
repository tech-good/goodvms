import { and, eq, ne, sql } from "drizzle-orm";
import type { Role } from "@/access/roles";
import { encryptOptional } from "@/crypto/envelope";
import type { KeyRing } from "@/crypto/keys";
import { hashToken, newToken } from "@/crypto/tokens";
import { getDb, type Database } from "./db";
import { loadDataKey } from "./keys";
import { VOLUNTEER_SESSION_DAYS } from "./maintenance";
import { people, sessions, settings } from "./schema";

// Server-side sessions (SESS-5). The browser holds a random 256-bit ID in
// an HttpOnly cookie; the database holds its hash. Team sessions end after
// the idle and absolute limits in settings (SESS-1); volunteers' after 30
// days (SESS-7). A new ID is issued at sign-in and after each fresh code.

type Tx = Pick<Database, "select" | "insert" | "update" | "delete" | "execute">;

export type RequestMeta = { ip: string; userAgent: string };

export type SessionInfo = {
  personId: string;
  role: Role;
  kind: "volunteer" | "team";
  steppedUpAt: Date;
  /** Team sessions only: when the session ends without activity. */
  idleExpiresAt: Date | null;
  absoluteExpiresAt: Date;
};

/** Activity is recorded at most once a minute. */
const TOUCH_AFTER_MS = 60_000;

export async function issueSession(tx: Tx, keys: KeyRing, personId: string, meta: RequestMeta): Promise<string> {
  const token = newToken();
  const idHash = hashToken(token);
  const key = await loadDataKey(tx, keys, personId);
  const ref = (column: string) => ({ table: "sessions", column, rowId: idHash });
  await tx.insert(sessions).values({
    idHash,
    personId,
    ip: encryptOptional(key, ref("ip"), meta.ip || null),
    device: encryptOptional(key, ref("device"), meta.userAgent.slice(0, 300) || null),
  });
  // Signing in is activity: it withdraws any retention warning (PRV-7).
  await tx.update(people).set({ lastActiveAt: new Date(), retentionWarnedAt: null }).where(eq(people.id, personId));
  return token;
}

/**
 * The session behind a cookie, if it's still valid. Records activity,
 * unless `touch` is false: checking how long a session has left mustn't
 * keep it alive (SESS-4).
 */
export async function lookupSession(db: Database, token: string, now = new Date(), touch = true): Promise<SessionInfo | null> {
  const idHash = hashToken(token);
  const [row] = await db
    .select({ session: sessions, person: { id: people.id, role: people.role, kind: people.kind, status: people.status }, limits: settings })
    .from(sessions)
    .innerJoin(people, eq(people.id, sessions.personId))
    .innerJoin(settings, eq(settings.id, 1))
    .where(eq(sessions.idHash, idHash));
  if (!row || row.person.status !== "active") return null;

  const { session, person, limits } = row;
  const team = person.kind === "team";
  const absoluteExpiresAt = new Date(
    session.createdAt.getTime() + (team ? limits.sessionMaxHours * 3_600_000 : VOLUNTEER_SESSION_DAYS * 86_400_000),
  );
  const idleExpiresAt = team ? new Date(session.lastActiveAt.getTime() + limits.sessionIdleMinutes * 60_000) : null;
  if (now >= absoluteExpiresAt || (idleExpiresAt && now >= idleExpiresAt)) {
    await db.delete(sessions).where(eq(sessions.idHash, idHash));
    return null;
  }

  let lastActive = session.lastActiveAt;
  if (touch && now.getTime() - lastActive.getTime() > TOUCH_AFTER_MS) {
    lastActive = now;
    await db.update(sessions).set({ lastActiveAt: now }).where(eq(sessions.idHash, idHash));
    await db.update(people).set({ lastActiveAt: now }).where(eq(people.id, person.id));
  }

  return {
    personId: person.id,
    role: person.role,
    kind: person.kind,
    steppedUpAt: session.lastStepUpAt,
    idleExpiresAt: team ? new Date(lastActive.getTime() + limits.sessionIdleMinutes * 60_000) : null,
    absoluteExpiresAt,
  };
}

/** Keeps a team session alive (SESS-4): the "keep working" button. */
export async function touchSession(db: Database, token: string) {
  await db.update(sessions).set({ lastActiveAt: new Date() }).where(eq(sessions.idHash, hashToken(token)));
}

/** Replaces a session's ID, keeping the session (SESS-5), and records a fresh code. */
export async function rotateSession(tx: Tx, token: string): Promise<string> {
  const next = newToken();
  const updated = await tx
    .update(sessions)
    .set({ idHash: hashToken(next), lastStepUpAt: new Date(), lastActiveAt: new Date() })
    .where(eq(sessions.idHash, hashToken(token)))
    .returning({ personId: sessions.personId });
  if (!updated.length) throw new Error("The session ended.");
  return next;
}

export async function endSession(db: Database, token: string) {
  await db.delete(sessions).where(eq(sessions.idHash, hashToken(token)));
}

/** "Sign out everywhere else" (SESS-6). */
export async function endOtherSessions(tx: Tx, personId: string, keepToken?: string) {
  await tx
    .delete(sessions)
    .where(keepToken ? and(eq(sessions.personId, personId), ne(sessions.idHash, hashToken(keepToken))) : eq(sessions.personId, personId));
}

/** An admin's "sign out everyone" (SESS-6), keeping the admin's own session. */
export async function endEveryonesSessions(tx: Tx, keepToken: string) {
  await tx.delete(sessions).where(ne(sessions.idHash, hashToken(keepToken)));
}

export async function countSessions(db: Database, personId: string) {
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(sessions).where(eq(sessions.personId, personId));
  return row?.n ?? 0;
}

// ---- for the request layer, on the app's own connection ---------------------

/** The session behind a cookie, for getCaller and the idle check. */
export function findSession(token: string, options: { touch?: boolean } = {}) {
  return lookupSession(getDb(), token, new Date(), options.touch ?? true);
}

export function keepSessionAlive(token: string) {
  return touchSession(getDb(), token);
}

export function signOutSession(token: string) {
  return endSession(getDb(), token);
}
