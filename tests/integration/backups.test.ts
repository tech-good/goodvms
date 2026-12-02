import { sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, test } from "vitest";
import type { Caller } from "@/access/roles";
import { processAlerts } from "@/data/alerts";
import { backupStatus, recordBackup } from "@/data/backups";
import { createPerson } from "@/data/people";
import { reset, testKeys } from "./env";
import { ORIGIN, app, queued, system } from "./helpers";

const keys = testKeys();
const admin = async (): Promise<Caller> => {
  const { id } = await createPerson({ caller: system, db: app.db, keys }, { kind: "team", role: "admin", email: "rosa@example.org", fullName: "Rosa" });
  return { kind: "person", personId: id, role: "admin", steppedUpAt: new Date() };
};

beforeEach(reset);
afterAll(() => app.pool.end());

describe("OPS-3, OPS-4, OPS-5: the record of backups", () => {
  test("OPS-5: admins see the last good backup, whether the last attempt failed, and the last restore", async () => {
    const rosa = await admin();
    expect(await backupStatus({ caller: rosa, db: app.db })).toEqual({ lastBackup: null, lastAttemptFailed: false, lastRestore: null });
    await recordBackup(app.db, { kind: "backup", file: "goodvms-20261030-021700.dump.age", bytes: 1000, ok: true });
    await recordBackup(app.db, { kind: "backup", file: "goodvms-20261031-021700.dump.age", ok: false, problem: "PG_DUMP" });
    await recordBackup(app.db, { kind: "restore", file: "goodvms-20261030-021700.dump.age", ok: true });
    const status = await backupStatus({ caller: rosa, db: app.db });
    expect(status.lastBackup).toMatchObject({ file: "goodvms-20261030-021700.dump.age" });
    expect(status.lastAttemptFailed).toBe(true);
    expect(status.lastRestore).toMatchObject({ file: "goodvms-20261030-021700.dump.age" });
    const staff: Caller = { kind: "person", personId: crypto.randomUUID(), role: "staff", steppedUpAt: new Date() };
    await expect(backupStatus({ caller: staff, db: app.db })).rejects.toThrow("permission");
  });

  test("AUD-2: a failed backup alerts every admin", async () => {
    const rosa = (await admin()) as { personId: string };
    await recordBackup(app.db, { kind: "backup", file: "x.dump.age", ok: false, problem: "no-backup-key" });
    expect(await processAlerts(app.db, keys, ORIGIN)).toBe(1);
    expect(await queued(keys, rosa.personId)).toMatchObject([{ template: "admin-alert", payload: { kind: "backup-failed" } }]);
  });

  test("OPS-3: the app's role can read everything a backup needs, including the migrations journal", async () => {
    const tables = await app.db.execute<{ schema: string; name: string }>(sql`
      SELECT schemaname AS schema, tablename AS name FROM pg_tables WHERE schemaname IN ('public', 'pgboss', 'drizzle')`);
    for (const { schema, name } of tables.rows) {
      const [row] = (await app.db.execute<{ ok: boolean }>(sql`SELECT has_table_privilege(${`${schema}.${name}`}, 'SELECT') AS ok`)).rows;
      expect(row!.ok, `${schema}.${name}`).toBe(true);
    }
  });
});
