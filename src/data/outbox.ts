import { and, eq, inArray, lte, sql } from "drizzle-orm";
import { decryptField, decryptOptional, encryptField } from "@/crypto/envelope";
import type { KeyRing } from "@/crypto/keys";
import type { Payload, TemplateName } from "@/email/templates";
import type { Database } from "./db";
import { loadDataKey } from "./keys";
import { emailOutbox, people } from "./schema";

// The email outbox (EML). The app queues email in the same transaction as
// the change it reports; the worker sends it. Payloads, which can hold
// sign-in links, are encrypted with the recipient's data key.

type Tx = Pick<Database, "select" | "insert">;

export const MAX_ATTEMPTS = 5;
/** How long a claimed email stays reserved for one worker. */
const LEASE_MS = 5 * 60 * 1000;

export async function queueEmail(tx: Tx, keys: KeyRing, personId: string, template: TemplateName, payload: Payload = {}) {
  const id = crypto.randomUUID();
  const key = await loadDataKey(tx, keys, personId);
  await tx.insert(emailOutbox).values({
    id,
    personId,
    template,
    payload: encryptField(key, { table: "email_outbox", column: "payload", rowId: id }, JSON.stringify(payload)),
  });
  return id;
}

/** Every active admin, for alerts (STF-5, AUTH-8). */
export async function queueEmailToAdmins(tx: Tx, keys: KeyRing, template: TemplateName, payload: Payload = {}, except?: string) {
  const admins = await tx
    .select({ id: people.id })
    .from(people)
    .where(and(eq(people.role, "admin"), eq(people.status, "active")));
  for (const admin of admins) {
    if (admin.id !== except) await queueEmail(tx, keys, admin.id, template, payload);
  }
}

export type DueEmail = {
  id: string;
  template: string;
  attempts: number;
  to: string;
  recipientName: string;
  payload: Payload;
};

/**
 * Reserves up to `limit` due emails for this worker and decrypts what
 * sending needs. A reservation lapses after five minutes, so an email a
 * crashed worker held is sent later.
 */
export async function claimDueEmails(db: Database, keys: KeyRing, limit = 10): Promise<DueEmail[]> {
  const claimed = await db.execute<{ id: string }>(sql`
    UPDATE email_outbox SET attempts = attempts + 1, next_attempt_at = now() + ${`${LEASE_MS} milliseconds`}::interval
    WHERE id IN (
      SELECT id FROM email_outbox
      WHERE status = 'pending' AND next_attempt_at <= now()
      ORDER BY next_attempt_at
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    )
    RETURNING id`);
  const ids = claimed.rows.map((r) => r.id);
  if (!ids.length) return [];

  const rows = await db
    .select({ email: emailOutbox, person: people })
    .from(emailOutbox)
    .innerJoin(people, eq(people.id, emailOutbox.personId))
    .where(inArray(emailOutbox.id, ids));

  const due: DueEmail[] = [];
  for (const { email, person } of rows) {
    const key = await loadDataKey(db, keys, person.id);
    const ref = (column: string) => ({ table: "people", column, rowId: person.id });
    due.push({
      id: email.id,
      template: email.template,
      attempts: email.attempts,
      to: decryptField(key, ref("email"), person.email),
      recipientName:
        decryptOptional(key, ref("preferred_name"), person.preferredName) ?? decryptField(key, ref("full_name"), person.fullName),
      payload: JSON.parse(decryptField(key, { table: "email_outbox", column: "payload", rowId: email.id }, email.payload)),
    });
  }
  return due;
}

export async function markSent(db: Database, id: string) {
  // The payload is no longer needed once sent; links in it stay valid
  // only until they expire anyway.
  await db.update(emailOutbox).set({ status: "sent", sentAt: new Date(), payload: "", lastError: null }).where(eq(emailOutbox.id, id));
}

/** Backs off 1, 4, 16, 64 minutes; gives up after MAX_ATTEMPTS. `reason` must hold no personal data. */
export async function markFailed(db: Database, id: string, attempts: number, reason: string) {
  const giveUp = attempts >= MAX_ATTEMPTS;
  await db
    .update(emailOutbox)
    .set({
      status: giveUp ? "failed" : "pending",
      lastError: reason.slice(0, 200),
      nextAttemptAt: new Date(Date.now() + 60_000 * 4 ** (attempts - 1)),
      ...(giveUp ? { payload: "" } : {}),
    })
    .where(eq(emailOutbox.id, id));
}

/** Sent and failed emails are kept 30 days, without their payloads. */
export async function pruneOutbox(db: Database) {
  await db
    .delete(emailOutbox)
    .where(and(inArray(emailOutbox.status, ["sent", "failed"]), lte(emailOutbox.createdAt, new Date(Date.now() - 30 * 86_400_000))));
}
