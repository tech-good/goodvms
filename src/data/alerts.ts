import { and, asc, eq, gt, gte, inArray, sql } from "drizzle-orm";
import type { KeyRing } from "@/crypto/keys";
import { appendAudit } from "./audit";
import type { Database } from "./db";
import { queueEmailToAdmins } from "./outbox";
import { alertState, auditLog, people } from "./schema";

// AUD-2: alerts to every admin, from the audit log. The worker runs the
// rules every minute over entries it hasn't seen yet. Alerts name no one:
// they link to the audit screen, filtered to the account concerned.
// (STF-5's alerts about new team members and new admins go out as the
// change happens.)

export const VIEW_LIMIT = 200; // volunteer records per account per hour (assumed)
export const FAILED_SIGN_IN_LIMIT = 5; // per team member in 15 minutes (assumed)

export type AlertKind = "bulk-export" | "settings-changed" | "failed-sign-ins" | "many-views" | "backup-failed" | "audit-chain-broken";

const IMMEDIATE: Record<string, AlertKind> = {
  "export.bulk": "bulk-export",
  "settings.update": "settings-changed",
  "notice.publish": "settings-changed",
  "backup.failed": "backup-failed",
  "audit.chain-broken": "audit-chain-broken",
};

async function alert(db: Database, keys: KeyRing, origin: string, kind: AlertKind, actorId: string | null) {
  const link = `${origin}/team/audit${actorId ? `?actor=${actorId}` : ""}`;
  await db.transaction(async (tx) => {
    await queueEmailToAdmins(tx, keys, "admin-alert", { kind, link });
    await appendAudit(tx, null, `alert.${kind}`, actorId ? "person" : undefined, actorId ?? undefined);
  });
}

/** Whether this kind of alert went out about this account within the window, so each goes once. */
async function alertedRecently(db: Database, kind: AlertKind, actorId: string, windowMs: number) {
  const [row] = await db
    .select({ id: auditLog.id })
    .from(auditLog)
    .where(and(eq(auditLog.action, `alert.${kind}`), eq(auditLog.subjectId, actorId), gte(auditLog.at, new Date(Date.now() - windowMs))))
    .limit(1);
  return Boolean(row);
}

export async function processAlerts(db: Database, keys: KeyRing, origin: string): Promise<number> {
  const [state] = await db.select().from(alertState).where(eq(alertState.id, 1));
  const after = state?.lastAuditId ?? 0;
  const entries = await db.select().from(auditLog).where(gt(auditLog.id, after)).orderBy(asc(auditLog.id)).limit(1000);
  if (!entries.length) return 0;
  let sent = 0;

  for (const e of entries) {
    if (e.action.startsWith("alert.")) continue;
    const immediate = IMMEDIATE[e.action];
    if (immediate) {
      await alert(db, keys, origin, immediate, e.actorId);
      sent++;
      continue;
    }

    if ((e.action === "sign-in.failed-password" || e.action === "sign-in.failed-code") && e.subjectId) {
      const [person] = await db.select({ kind: people.kind }).from(people).where(eq(people.id, e.subjectId));
      if (person?.kind !== "team" || (await alertedRecently(db, "failed-sign-ins", e.subjectId, 15 * 60_000))) continue;
      const [count] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(auditLog)
        .where(
          and(
            eq(auditLog.subjectId, e.subjectId),
            inArray(auditLog.action, ["sign-in.failed-password", "sign-in.failed-code"]),
            gte(auditLog.at, new Date(e.at.getTime() - 15 * 60_000)),
          ),
        );
      if ((count?.n ?? 0) >= FAILED_SIGN_IN_LIMIT) {
        await alert(db, keys, origin, "failed-sign-ins", e.subjectId);
        sent++;
      }
    }

    if (e.records > 0 && e.actorId && !(await alertedRecently(db, "many-views", e.actorId, 3_600_000))) {
      const [sum] = await db
        .select({ n: sql<number>`coalesce(sum(${auditLog.records}), 0)::int` })
        .from(auditLog)
        .where(and(eq(auditLog.actorId, e.actorId), gte(auditLog.at, new Date(e.at.getTime() - 3_600_000))));
      if ((sum?.n ?? 0) > VIEW_LIMIT) {
        await alert(db, keys, origin, "many-views", e.actorId);
        sent++;
      }
    }
  }

  await db.update(alertState).set({ lastAuditId: entries.at(-1)!.id }).where(eq(alertState.id, 1));
  return sent;
}
