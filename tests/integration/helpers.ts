import { eq, sql } from "drizzle-orm";
import { codeAt, currentStep } from "@/auth/totp";
import { decryptField } from "@/crypto/envelope";
import type { KeyRing } from "@/crypto/keys";
import { connect } from "@/data/db";
import { loadDataKey } from "@/data/keys";
import { emailOutbox, teamFactors } from "@/data/schema";
import { publishNotice } from "@/data/settings";
import { APP_URL, owner } from "./env";

export const app = connect(APP_URL, 4);
export const ORIGIN = "https://volunteer.example.org";
export const META = { ip: "203.0.113.7", userAgent: "Mozilla/5.0 (Test) Firefox/140.0" };
export const NOTICE = "We keep your name, email and the events you join, to organise volunteering. Ask us to delete them at any time.";
export const system = { kind: "system", job: "test" } as const;

export async function publishTestNotice(keys: KeyRing, text = NOTICE) {
  return publishNotice({ caller: system, db: app.db, keys }, text);
}

/** The emails queued for a person, with their payloads decrypted. */
export async function queued(keys: KeyRing, personId?: string) {
  const rows = await app.db.select().from(emailOutbox).where(personId ? eq(emailOutbox.personId, personId) : sql`true`);
  const out: { template: string; personId: string; payload: Record<string, string | number> }[] = [];
  for (const row of rows) {
    const key = await loadDataKey(app.db, keys, row.personId);
    const payload = row.payload ? JSON.parse(decryptField(key, { table: "email_outbox", column: "payload", rowId: row.id }, row.payload)) : {};
    out.push({ template: row.template, personId: row.personId, payload });
  }
  return out;
}

export const tokenOf = (link: string | number | undefined) => String(link).split("/").pop()!;

/** Acts as the person's authenticator app, for a step after the last one used. */
export async function totpCode(keys: KeyRing, personId: string, secret?: Uint8Array, offset = 0) {
  if (!secret) {
    const [factor] = await app.db.select().from(teamFactors).where(eq(teamFactors.personId, personId));
    const key = await loadDataKey(app.db, keys, personId);
    secret = new Uint8Array(Buffer.from(decryptField(key, { table: "team_factors", column: "totp_secret", rowId: personId }, factor!.totpSecret), "base64url"));
  }
  return codeAt(secret, currentStep() + offset);
}

/** Moves a timestamp column back, as the owner, to test expiry. */
export async function age(table: string, column: string, by: string, where = sql`true`) {
  await owner.db.execute(sql`UPDATE ${sql.identifier(table)} SET ${sql.identifier(column)} = ${sql.identifier(column)} - ${by}::interval WHERE ${where}`);
}

/** Forgets the last TOTP step used, so a test can use the current code again without waiting 30 seconds. */
export async function forgetLastStep(personId: string) {
  await owner.db.execute(sql`UPDATE team_factors SET last_used_step = NULL WHERE person_id = ${personId}`);
}
