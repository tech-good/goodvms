import { and, eq, isNull, lt, or } from "drizzle-orm";
import type { KeyRing } from "@/crypto/keys";
import messages from "../../messages/en.json";
import type { Database } from "./db";
import { loadDataKeys } from "./keys";
import { queueEmail } from "./outbox";
import { decryptPerson } from "./people";
import { missingRequired } from "./profile";
import { people, settings } from "./schema";

// VOL-14: when a profile field becomes required, volunteers who signed up
// before and haven't given it are emailed once, with a link to their
// profile, which asks them too. Their sign-ups stand meanwhile.

const BATCH = 200;
const NAMES = messages.FieldNames as Record<string, string>;

/** The worker's job: checks volunteers not yet checked since a field last became required. */
export async function remindIncompleteProfiles(db: Database, keys: KeyRing, origin: string): Promise<{ checked: number; emailed: number }> {
  const [s] = await db.select({ since: settings.fieldsRequiredAt, fields: settings.profileFields }).from(settings).where(eq(settings.id, 1));
  if (!s?.since) return { checked: 0, emailed: 0 };
  const since = s.since;
  return db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(people)
      .where(
        and(
          eq(people.kind, "volunteer"),
          eq(people.status, "active"),
          // Those who signed up since were asked for every required field then.
          lt(people.createdAt, since),
          or(isNull(people.profileCheckedAt), lt(people.profileCheckedAt, since)),
        ),
      )
      .limit(BATCH)
      .for("update", { skipLocked: true });
    const dataKeys = await loadDataKeys(tx, keys, rows.map((r) => r.id));
    let emailed = 0;
    for (const row of rows) {
      const key = dataKeys.get(row.id);
      if (key) {
        const missing = missingRequired(s.fields, decryptPerson(key, row));
        if (missing.length) {
          const names = missing.map((f) => NAMES[f] ?? f);
          const fields = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0]!;
          await queueEmail(tx, keys, row.id, "profile-incomplete", { fields, link: `${origin}/me#profile` });
          emailed++;
        }
      }
      await tx.update(people).set({ profileCheckedAt: new Date() }).where(eq(people.id, row.id));
    }
    return { checked: rows.length, emailed };
  });
}
