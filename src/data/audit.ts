import { createHash } from "node:crypto";
import { and, asc, desc, eq, gte, lte, sql } from "drizzle-orm";
import { requirePermission } from "@/access/policies";
import type { Caller } from "@/access/roles";
import { resolveDb, type DataContext } from "./context";
import type { Database } from "./db";
import { auditLog } from "./schema";

// The audit log (AUD-1). Entries record who did what to which record, by
// ID, with no personal data. Each holds the hash of the entry before it,
// so a removed or altered entry breaks the chain; the worker checks it
// nightly. Entries are added under an advisory lock, one at a time.

type Writer = Pick<Database, "transaction">;
const CHAIN_LOCK = 0x4f564d53; // "OVMS"

type Entry = { at: Date; actorId: string | null; action: string; subjectType: string | null; subjectId: string | null; records: number };

export function entryHash(prevHash: string | null, e: Entry): string {
  return createHash("sha256")
    .update([prevHash ?? "", e.at.toISOString(), e.actorId ?? "", e.action, e.subjectType ?? "", e.subjectId ?? "", String(e.records)].join("|"))
    .digest("base64url");
}

export async function appendAudit(
  db: Writer,
  actor: Caller | string | null,
  action: string,
  subjectType?: string,
  subjectId?: string,
  options: { records?: number } = {},
) {
  const actorId = typeof actor === "string" ? actor : actor?.kind === "person" ? actor.personId : null;
  // A savepoint inside a caller's transaction, or a transaction of its own:
  // either way the lock holds until the entry is committed.
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${CHAIN_LOCK})`);
    const [last] = await tx.select({ hash: auditLog.hash }).from(auditLog).orderBy(desc(auditLog.id)).limit(1);
    const entry: Entry = { at: new Date(), actorId, action, subjectType: subjectType ?? null, subjectId: subjectId ?? null, records: options.records ?? 0 };
    const prevHash = last?.hash ?? null;
    await tx.insert(auditLog).values({ ...entry, prevHash, hash: entryHash(prevHash, entry) });
  });
}

/** Nightly: recomputes the chain. Returns the first entry that doesn't fit, if any. */
export async function verifyAuditChain(db: Database): Promise<{ ok: true; checked: number } | { ok: false; brokenAt: number }> {
  let prev: string | null | undefined;
  let checked = 0;
  let after = 0;
  for (;;) {
    const rows = await db.select().from(auditLog).where(sql`${auditLog.id} > ${after}`).orderBy(asc(auditLog.id)).limit(5000);
    if (!rows.length) return { ok: true, checked };
    for (const row of rows) {
      after = row.id;
      // Entries from before the chain existed carry no hash.
      if (prev === undefined && !row.hash) continue;
      // The oldest remaining entry's predecessor may have been pruned (AUD-4).
      if (prev !== undefined && row.prevHash !== prev) return { ok: false, brokenAt: row.id };
      if (!row.hash || row.hash !== entryHash(row.prevHash, row)) return { ok: false, brokenAt: row.id };
      prev = row.hash;
      checked++;
    }
  }
}

/** AUD-4: removes entries older than the organisation's retention period, through the owner's function. */
export async function pruneAuditLog(db: Database, months: number): Promise<number> {
  const cutoff = new Date();
  cutoff.setUTCMonth(cutoff.getUTCMonth() - months);
  const result = await db.execute<{ removed: string }>(sql`SELECT prune_audit_log(${cutoff.toISOString()}::timestamptz) AS removed`);
  return Number(result.rows[0]?.removed ?? 0);
}

export type AuditEntry = typeof auditLog.$inferSelect;

/**
 * PRV-8: "which records could this account reach, and when?" and "who
 * viewed or changed this record?". Admins only.
 */
export async function searchAudit(
  ctx: DataContext,
  filter: { actorId?: string; subjectId?: string; from?: Date; to?: Date; page?: number },
): Promise<{ entries: AuditEntry[]; hasMore: boolean }> {
  requirePermission(ctx.caller, "audit.read");
  const db = resolveDb(ctx);
  const page = Math.max(1, filter.page ?? 1);
  const conditions = [
    ...(filter.actorId ? [eq(auditLog.actorId, filter.actorId)] : []),
    ...(filter.subjectId ? [eq(auditLog.subjectId, filter.subjectId)] : []),
    ...(filter.from ? [gte(auditLog.at, filter.from)] : []),
    ...(filter.to ? [lte(auditLog.at, filter.to)] : []),
  ];
  const rows = await db
    .select()
    .from(auditLog)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(auditLog.id))
    .limit(101)
    .offset((page - 1) * 100);
  await appendAudit(db, ctx.caller, "audit.search", filter.actorId ? "person" : filter.subjectId ? "record" : undefined, filter.actorId ?? filter.subjectId);
  return { entries: rows.slice(0, 100), hasMore: rows.length > 100 };
}
