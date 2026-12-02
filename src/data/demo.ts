import { eq } from "drizzle-orm";
import { isDemo } from "@/demo/mode";
import { connect, type Database } from "./db";
import { settings } from "./schema";

// DEMO-5: a demo's database carries a marker, so a real installation
// pointed at one refuses to start.

export class DemoMarkerError extends Error {
  name = "DemoMarkerError";
  constructor() {
    super("This database belongs to a demo (DEMO-5). A real installation won't start on it. Start the demo with ./vms demo start, or point DATABASE_URL at the real database.");
  }
}

/** Throws if this isn't a demo but the database is one's. */
export async function checkDemoMarker(db: Database, env: Record<string, string | undefined> = process.env) {
  if (isDemo(env)) return;
  const [row] = await db.select({ demo: settings.demo }).from(settings).where(eq(settings.id, 1));
  if (row?.demo) throw new DemoMarkerError();
}

/** For entry points: checks the marker on a short-lived connection, then lets go of it. */
export async function checkDemoMarkerAt(url: string, env: Record<string, string | undefined> = process.env) {
  const { db, pool } = connect(url, 1);
  try {
    await checkDemoMarker(db, env);
  } finally {
    await pool.end();
  }
}
