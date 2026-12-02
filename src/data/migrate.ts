import path from "node:path";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { PgBoss } from "pg-boss";
import { PGBOSS_SCHEMA, QUEUES } from "@/worker/queues";
import { connect } from "./db";

/**
 * Brings the database up to date, connected as the owner role (HRD-2):
 * the app's own migrations, then pg-boss's schema and queues, then the
 * app role's grants on pg-boss's tables.
 */
export async function migrateDatabase(ownerUrl: string, migrationsFolder = path.resolve("drizzle")) {
  const { db, pool } = connect(ownerUrl, 1);
  try {
    await migrate(db, { migrationsFolder });

    const boss = new PgBoss({
      connectionString: ownerUrl,
      schema: PGBOSS_SCHEMA,
      migrate: true,
      schedule: false,
      supervise: false,
      max: 1,
    });
    boss.on("error", () => {});
    await boss.start();
    for (const name of Object.values(QUEUES)) {
      if (!(await boss.getQueue(name))) await boss.createQueue(name);
    }
    await boss.stop({ graceful: false });

    await db.execute(sql`GRANT USAGE ON SCHEMA pgboss TO vms_app`);
    await db.execute(sql`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA pgboss TO vms_app`);
    await db.execute(sql`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA pgboss TO vms_app`);
    await db.execute(sql`GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pgboss TO vms_app`);
  } finally {
    await pool.end();
  }
}
