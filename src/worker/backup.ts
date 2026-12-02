import type { KeyRing } from "@/crypto/keys";
import type { Database } from "@/data/db";
import { recordBackup } from "@/data/backups";
import { log } from "@/log";
import { backupName, pgDump, rotate, writeEncrypted } from "@/ops/backup";

/** OPS-3: one encrypted backup, recorded either way. A failure alerts every admin (AUD-2). */
export async function runBackup(db: Database, keys: KeyRing, url: string, dir: string): Promise<{ ok: boolean; file: string }> {
  const file = backupName();
  if (!keys.backupRecipient) {
    await recordBackup(db, { kind: "backup", file, ok: false, problem: "no-backup-key" });
    log.error("No backup key in the key file. Run ./vms keys add-backup-key on the server.");
    return { ok: false, file };
  }
  try {
    const dump = pgDump(url);
    const [written] = await Promise.all([writeEncrypted(dump.stream, keys.backupRecipient, dir, file), dump.done]);
    const removed = await rotate(dir);
    await recordBackup(db, { kind: "backup", file, bytes: written.bytes, ok: true });
    log.info("Backup made", { file, bytes: written.bytes, removedOld: removed.length });
    return { ok: true, file };
  } catch (error) {
    const code = (error as { code?: string }).code ?? "failed";
    await recordBackup(db, { kind: "backup", file, ok: false, problem: code });
    log.error("Backup failed", { error });
    return { ok: false, file };
  }
}
