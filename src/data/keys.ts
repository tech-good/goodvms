import { and, eq, inArray } from "drizzle-orm";
import { newDataKey, unwrapDataKey, wrapDataKey, type DataKey } from "@/crypto/envelope";
import type { KeyRing } from "@/crypto/keys";
import type { Database } from "./db";
import { dataKeys } from "./schema";

type Tx = Pick<Database, "select" | "insert">;

/** A person's current data key, unwrapped (ENC-2). */
export async function loadDataKey(db: Tx, keys: KeyRing, personId: string): Promise<DataKey> {
  const [row] = await db
    .select()
    .from(dataKeys)
    .where(and(eq(dataKeys.ownerId, personId), eq(dataKeys.version, 1)));
  if (!row) throw new Error("This person has no data key.");
  return unwrapDataKey(keys, personId, row.version, row.wrappedKey);
}

/** Creates and stores a data key for a new person. Their row must exist. */
export async function createDataKey(db: Tx, keys: KeyRing, personId: string): Promise<DataKey> {
  const key = newDataKey(personId);
  await db.insert(dataKeys).values({
    ownerId: personId,
    version: key.version,
    wrappedKey: wrapDataKey(keys, key),
    kekVersion: keys.currentKekVersion,
  });
  return key;
}

/** Many people's data keys in one query, for lists (QLT-3). */
export async function loadDataKeys(db: Pick<Database, "select">, keys: KeyRing, personIds: string[]): Promise<Map<string, DataKey>> {
  const out = new Map<string, DataKey>();
  for (let i = 0; i < personIds.length; i += 5000) {
    const batch = personIds.slice(i, i + 5000);
    if (!batch.length) continue;
    const rows = await db.select().from(dataKeys).where(and(inArray(dataKeys.ownerId, batch), eq(dataKeys.version, 1)));
    for (const row of rows) out.set(row.ownerId, unwrapDataKey(keys, row.ownerId, row.version, row.wrappedKey));
  }
  return out;
}
