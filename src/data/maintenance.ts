import { and, eq, lt, or, sql } from "drizzle-orm";
import type { Database } from "./db";
import { pruneOutbox } from "./outbox";
import { authTokens, people, sessions, settings, signInAttempts } from "./schema";

// Hourly clean-up, run by the worker as the installation.

export const PENDING_SIGN_UP_HOURS = 24; // VOL-3 (assumed)
export const INVITATION_HOURS = 72; // STF-2 (assumed)
export const VOLUNTEER_SESSION_DAYS = 30; // SESS-7

const ago = (ms: number) => new Date(Date.now() - ms);
const HOUR = 3_600_000;

export async function purgeExpired(db: Database) {
  // Unconfirmed sign-ups and unaccepted invitations, with their data keys.
  const pending = await db
    .delete(people)
    .where(
      or(
        and(eq(people.status, "pending"), lt(people.createdAt, ago(PENDING_SIGN_UP_HOURS * HOUR))),
        and(eq(people.status, "invited"), lt(people.createdAt, ago(INVITATION_HOURS * HOUR))),
      ),
    )
    .returning({ id: people.id });

  await db.delete(authTokens).where(or(lt(authTokens.expiresAt, new Date()), lt(authTokens.usedAt, ago(HOUR))));
  await db.delete(signInAttempts).where(lt(signInAttempts.expiresAt, new Date()));

  // Sessions past the longest limit any setting allows; shorter limits are
  // enforced on every request.
  await db.execute(sql`
    DELETE FROM ${sessions} s USING ${people} p, ${settings} st
    WHERE s.person_id = p.id AND st.id = 1 AND (
      (p.kind = 'volunteer' AND s.created_at < now() - make_interval(days => ${VOLUNTEER_SESSION_DAYS}))
      OR (p.kind = 'team' AND (s.created_at < now() - make_interval(hours => st.session_max_hours)
                            OR s.last_active_at < now() - make_interval(mins => st.session_idle_minutes)))
    )`);

  await pruneOutbox(db);
  return { pendingRemoved: pending.length };
}
