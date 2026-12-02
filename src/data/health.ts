import { sql } from "drizzle-orm";
import { getDb } from "./db";

/** True when the database answers. Says nothing else, since the health route is public. */
export async function databaseIsUp(): Promise<boolean> {
  try {
    await getDb().execute(sql`select 1`);
    return true;
  } catch {
    return false;
  }
}
