import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

export type Database = NodePgDatabase<typeof schema>;
/** A transaction, as passed to db.transaction()'s callback. */
export type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

let pool: Pool | undefined;
let db: Database | undefined;

export function connect(connectionString: string, max = 10): { db: Database; pool: Pool } {
  const p = new Pool({ connectionString, max, application_name: "goodvms" });
  return { db: drizzle(p, { schema }), pool: p };
}

/** The app's connection, as the vms_app role (HRD-2). */
export function getDb(): Database {
  if (!db) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL isn't set.");
    ({ db, pool } = connect(url));
  }
  return db;
}

export async function closeDb() {
  await pool?.end();
  pool = undefined;
  db = undefined;
}
