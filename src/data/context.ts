import type { Caller } from "@/access/roles";
import { getKeyRing, type KeyRing } from "@/crypto/keys";
import { getDb, type Database } from "./db";

/** Everything a data access function needs. Tests pass their own db and keys. */
export type DataContext = {
  caller: Caller;
  db?: Database;
  keys?: KeyRing;
};

/** The keys load only when a function reads them: those that never decrypt never touch the key file. */
export function resolve(ctx: DataContext): { caller: Caller; db: Database; keys: KeyRing } {
  return {
    caller: ctx.caller,
    db: ctx.db ?? getDb(),
    get keys() {
      return ctx.keys ?? getKeyRing();
    },
  };
}

export function resolveDb(ctx: Pick<DataContext, "db">) {
  return ctx.db ?? getDb();
}
