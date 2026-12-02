import { and, desc, eq } from "drizzle-orm";
import { requirePermission } from "@/access/policies";
import { appendAudit } from "./audit";
import { resolveDb, type DataContext } from "./context";
import type { Database } from "./db";
import { backups } from "./schema";

// OPS-3 to OPS-5: the record of backups and restores. The files themselves
// live in the backups volume, encrypted (src/ops/backup.ts).

export async function recordBackup(db: Database, entry: { kind: "backup" | "restore"; file: string; bytes?: number; ok: boolean; problem?: string }) {
  await db.insert(backups).values({ ...entry, problem: entry.problem?.slice(0, 80) ?? null });
  const action = entry.kind === "restore" ? "backup.restore" : entry.ok ? "backup.complete" : "backup.failed";
  await appendAudit(db, null, action, "backup", entry.file);
}

/** OPS-5: when the last good backup and the last restore happened, for admins. */
export async function backupStatus(ctx: DataContext) {
  requirePermission(ctx.caller, "settings.update");
  const db = resolveDb(ctx);
  const [lastBackup] = await db.select().from(backups).where(and(eq(backups.kind, "backup"), eq(backups.ok, true))).orderBy(desc(backups.at)).limit(1);
  const [lastAttempt] = await db.select().from(backups).where(eq(backups.kind, "backup")).orderBy(desc(backups.at)).limit(1);
  const [lastRestore] = await db.select().from(backups).where(eq(backups.kind, "restore")).orderBy(desc(backups.at)).limit(1);
  return { lastBackup: lastBackup ?? null, lastAttemptFailed: lastAttempt ? !lastAttempt.ok : false, lastRestore: lastRestore ?? null };
}
