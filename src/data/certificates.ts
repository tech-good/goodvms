import { randomBytes, randomUUID } from "node:crypto";
import { and, asc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { requirePermission } from "@/access/policies";
import { ForbiddenError, type Caller } from "@/access/roles";
import { DEFAULT_ACCENT, DESIGNS, renderCertificates, SAMPLE, type CertificateContent, type CertificateStyle } from "@/certificates/pdf";
import type { KeyRing } from "@/crypto/keys";
import { decryptField, encryptField } from "@/crypto/envelope";
import { sniffLogo, MAX_LOGO_BYTES } from "@/domain/brand";
import { toLocal } from "@/domain/events";
import { encodeSignature } from "@/media/photo";
import { appendAudit } from "./audit";
import { resolve, resolveDb, type DataContext } from "./context";
import type { Database, Tx } from "./db";
import { loadDataKey, loadDataKeys } from "./keys";
import { queueEmail } from "./outbox";
import { decryptPerson } from "./people";
import { brandLogo, certificates, certificateSignature, events, eventSignups, people, programmes, programmeSessions, sessionAttendance, settings } from "./schema";
import { demoName } from "@/demo/mode";

// CRT-1 to CRT-10: certificates. Staff create them for an event's
// attended volunteers, or a programme's members over a date range, then
// send them; they're never issued automatically (CRT-3). Each record keeps
// what the certificate says; the PDF is drawn when needed (CRT-6).

type CertificateRow = typeof certificates.$inferSelect;
export type Scope = { eventId: string } | { programmeId: string };

const nameRef = (id: string) => ({ table: "certificates", column: "full_name", rowId: id });

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
/** CRT-7: 128 random bits as 26 base-32 characters. */
export function newCertificateNumber(): string {
  const bytes = randomBytes(16);
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

const actorOf = (caller: Caller) => (caller.kind === "person" ? caller.personId : null);
const scopeWhere = (scope: Scope) => ("eventId" in scope ? eq(certificates.eventId, scope.eventId) : eq(certificates.programmeId, scope.programmeId));
const scopeSubject = (scope: Scope): [string, string] => ("eventId" in scope ? ["event", scope.eventId] : ["programme", scope.programmeId]);

/** Inserts one certificate, its name encrypted with the volunteer's data key. */
async function insertCertificate(tx: Tx, keys: KeyRing, values: Omit<typeof certificates.$inferInsert, "id" | "number" | "fullName">, person: typeof people.$inferSelect) {
  const key = await loadDataKey(tx, keys, person.id);
  const name = decryptPerson(key, person).fullName;
  const id = randomUUID();
  await tx.insert(certificates).values({ ...values, id, number: newCertificateNumber(), fullName: encryptField(key, nameRef(id), name) });
}

export type IssueOutcome = { issued: number } | "not-found";

/** CRT-1: a certificate for each volunteer marked attended who hasn't one for this event. */
export async function issueEventCertificates(ctx: DataContext, eventId: string): Promise<IssueOutcome> {
  requirePermission(ctx.caller, "certificates.issue");
  if (!z.uuid().safeParse(eventId).success) return "not-found";
  const { db, keys, caller } = resolve(ctx);
  return db.transaction(async (tx) => {
    const [event] = await tx.select().from(events).where(eq(events.id, eventId)).for("update");
    if (!event) return "not-found";
    const attended = await tx
      .select({ minutes: eventSignups.minutes, person: people })
      .from(eventSignups)
      .innerJoin(people, eq(people.id, eventSignups.personId))
      .where(and(eq(eventSignups.eventId, eventId), eq(eventSignups.status, "attended")));
    const have = new Set(
      (await tx.select({ personId: certificates.personId }).from(certificates).where(and(eq(certificates.eventId, eventId), isNull(certificates.revokedAt)))).map((r) => r.personId),
    );
    const day = toLocal(event.startsAt, event.timeZone).date;
    let issued = 0;
    for (const { minutes, person } of attended) {
      if (have.has(person.id)) continue;
      await insertCertificate(tx, keys, { personId: person.id, kind: "event", eventId, activity: event.title, fromDate: day, toDate: day, minutes: minutes ?? 0, issuedBy: actorOf(caller) }, person);
      issued++;
    }
    if (issued) await appendAudit(tx, caller, "certificate.issue", "event", eventId, { records: issued });
    return { issued };
  });
}

export const rangeInput = z
  .object({
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the first date."),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the last date."),
  })
  .refine((v) => v.to >= v.from, { path: ["to"], message: "Choose a last date on or after the first." });

/**
 * CRT-2: a certificate for each member who attended at least one session
 * between two dates, with the sessions and hours, unless they have one
 * for the same dates already.
 */
export async function issueProgrammeCertificates(ctx: DataContext, programmeId: string, range: z.input<typeof rangeInput>): Promise<IssueOutcome> {
  requirePermission(ctx.caller, "certificates.issue");
  if (!z.uuid().safeParse(programmeId).success) return "not-found";
  const { from, to } = rangeInput.parse(range);
  const { db, keys, caller } = resolve(ctx);
  return db.transaction(async (tx) => {
    const [programme] = await tx.select().from(programmes).where(eq(programmes.id, programmeId)).for("update");
    if (!programme) return "not-found";
    const localDay = sql`(${programmeSessions.startsAt} AT TIME ZONE ${programme.timeZone})::date`;
    const totals = await tx
      .select({ personId: sessionAttendance.personId, sessions: sql<number>`count(*)::int`, minutes: sql<number>`coalesce(sum(${sessionAttendance.minutes}), 0)::int` })
      .from(sessionAttendance)
      .innerJoin(programmeSessions, eq(programmeSessions.id, sessionAttendance.sessionId))
      .where(
        and(
          eq(programmeSessions.programmeId, programmeId),
          eq(sessionAttendance.status, "attended"),
          isNotNull(sessionAttendance.personId),
          sql`${localDay} BETWEEN ${from}::date AND ${to}::date`,
        ),
      )
      .groupBy(sessionAttendance.personId);
    const ids = totals.map((r) => r.personId!);
    const persons = ids.length ? await tx.select().from(people).where(inArray(people.id, ids)) : [];
    const have = new Set(
      (
        await tx
          .select({ personId: certificates.personId })
          .from(certificates)
          .where(and(eq(certificates.programmeId, programmeId), eq(certificates.fromDate, from), eq(certificates.toDate, to), isNull(certificates.revokedAt)))
      ).map((r) => r.personId),
    );
    let issued = 0;
    for (const person of persons) {
      if (have.has(person.id)) continue;
      const t = totals.find((r) => r.personId === person.id)!;
      await insertCertificate(
        tx,
        keys,
        { personId: person.id, kind: "programme", programmeId, activity: programme.title, fromDate: from, toDate: to, minutes: t.minutes, sessions: t.sessions, issuedBy: actorOf(caller) },
        person,
      );
      issued++;
    }
    if (issued) await appendAudit(tx, caller, "certificate.issue", "programme", programmeId, { records: issued });
    return { issued };
  });
}

export type CertificateView = {
  id: string;
  number: string;
  name: string;
  from: string;
  to: string;
  minutes: number;
  sessions: number | null;
  issuedAt: Date;
  sentAt: Date | null;
  revokedAt: Date | null;
};

/** The certificates for an event or programme, for staff. Reading names is logged. */
export async function listCertificates(ctx: DataContext, scope: Scope): Promise<CertificateView[]> {
  requirePermission(ctx.caller, "certificates.issue");
  const { db, keys, caller } = resolve(ctx);
  const rows = await db.select().from(certificates).where(scopeWhere(scope)).orderBy(asc(certificates.issuedAt));
  const dataKeys = await loadDataKeys(db, keys, [...new Set(rows.map((r) => r.personId))]);
  const out: CertificateView[] = [];
  for (const r of rows) {
    const key = dataKeys.get(r.personId);
    if (!key) continue;
    out.push({ id: r.id, number: r.number, name: decryptField(key, nameRef(r.id), r.fullName), from: r.fromDate, to: r.toDate, minutes: r.minutes, sessions: r.sessions, issuedAt: r.issuedAt, sentAt: r.sentAt, revokedAt: r.revokedAt });
  }
  if (out.length) await appendAudit(db, caller, "certificate.list", ...scopeSubject(scope), { records: out.length });
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** CRT-3: emails each volunteer their own certificate, once. Returns how many were queued. */
export async function sendCertificates(ctx: DataContext, scope: Scope, origin: string): Promise<number> {
  requirePermission(ctx.caller, "certificates.issue");
  const { db, keys, caller } = resolve(ctx);
  return db.transaction(async (tx) => {
    const due = await tx
      .select()
      .from(certificates)
      .where(and(scopeWhere(scope), isNull(certificates.sentAt), isNull(certificates.revokedAt)))
      .for("update");
    const now = new Date();
    for (const c of due) {
      await queueEmail(tx, keys, c.personId, "certificate", { activity: c.activity, certificate: c.id, link: `${origin}/me#certificates` });
      await tx.update(certificates).set({ sentAt: now }).where(eq(certificates.id, c.id));
    }
    if (due.length) await appendAudit(tx, caller, "certificate.send", ...scopeSubject(scope), { records: due.length });
    return due.length;
  });
}

/** CRT-8: a certificate issued in error stops being valid. Returns its event or programme. */
export async function revokeCertificate(ctx: DataContext, id: string): Promise<Scope | null> {
  requirePermission(ctx.caller, "certificates.issue");
  if (!z.uuid().safeParse(id).success) return null;
  const { db, caller } = resolve(ctx);
  const [row] = await db
    .update(certificates)
    .set({ revokedAt: new Date(), revokedBy: actorOf(caller) })
    .where(and(eq(certificates.id, id), isNull(certificates.revokedAt)))
    .returning();
  if (!row) return null;
  await appendAudit(db, caller, "certificate.revoke", "certificate", id);
  return row.eventId ? { eventId: row.eventId } : row.programmeId ? { programmeId: row.programmeId } : null;
}

export type MyCertificate = { id: string; activity: string; kind: "event" | "programme"; from: string; to: string; minutes: number; sessions: number | null; valid: boolean };

/** CRT-6: the certificates sent to a volunteer. */
export async function myCertificates(ctx: DataContext): Promise<MyCertificate[]> {
  if (ctx.caller.kind !== "person" || ctx.caller.role !== "volunteer") throw new ForbiddenError();
  const rows = await resolveDb(ctx)
    .select()
    .from(certificates)
    .where(and(eq(certificates.personId, ctx.caller.personId), isNotNull(certificates.sentAt)))
    .orderBy(asc(certificates.fromDate));
  return rows.reverse().map((r) => ({ id: r.id, activity: r.activity, kind: r.kind, from: r.fromDate, to: r.toDate, minutes: r.minutes, sessions: r.sessions, valid: !r.revokedAt }));
}

// ---- PDFs -------------------------------------------------------------------------

/** CRT-4, CRT-10: the design, logo and signatory, from the settings. */
export async function certificateStyle(db: Pick<Database, "select">, origin: string): Promise<CertificateStyle> {
  const [s] = await db.select().from(settings).where(eq(settings.id, 1));
  const [logo] = await db.select({ data: brandLogo.data }).from(brandLogo).where(eq(brandLogo.id, 1));
  const [signature] = await db.select({ data: certificateSignature.data }).from(certificateSignature).where(eq(certificateSignature.id, 1));
  return {
    design: s?.certificateDesign ?? "classic",
    organisation: demoName(s?.organisationName ?? ""),
    accent: s?.accentColour || DEFAULT_ACCENT,
    logo: logo?.data ?? null,
    signatory: { name: s?.signatoryName ?? "", title: s?.signatoryTitle ?? "", image: signature?.data ?? null },
    verifyUrl: s?.certificateVerification ? (n: string) => `${origin}/verify/${n}` : null,
  };
}

function contentOf(row: CertificateRow, name: string): CertificateContent {
  return { number: row.number, name, kind: row.kind, activity: row.activity, from: row.fromDate, to: row.toDate, minutes: row.minutes, sessions: row.sessions };
}

const slug = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .toLowerCase()
    .slice(0, 60) || "certificate";

export type Pdf = { filename: string; pdf: Buffer };

/**
 * CRT-6: one certificate's PDF: for the volunteer it was sent to, while it's
 * valid; for staff, any certificate, logged as viewing personal data.
 */
export async function certificatePdf(ctx: DataContext, id: string, origin: string): Promise<Pdf | null> {
  if (!z.uuid().safeParse(id).success) return null;
  const { db, keys, caller } = resolve(ctx);
  const [row] = await db.select().from(certificates).where(eq(certificates.id, id));
  if (!row) return null;
  if (caller.kind === "person" && caller.role === "volunteer") {
    if (row.personId !== caller.personId || !row.sentAt || row.revokedAt) return null;
  } else if (caller.kind === "system") {
    // The worker, emailing it (CRT-3): not once it's been revoked (CRT-8).
    if (row.revokedAt) return null;
  } else {
    requirePermission(caller, "certificates.issue");
    await appendAudit(db, caller, "certificate.download", "certificate", id, { records: 1 });
  }
  const key = await loadDataKey(db, keys, row.personId);
  const pdf = await renderCertificates([contentOf(row, decryptField(key, nameRef(row.id), row.fullName))], await certificateStyle(db, origin));
  return { filename: `certificate-${slug(row.activity)}.pdf`, pdf };
}

/** For the worker: the PDF a certificate email carries, unless it was revoked or its volunteer erased since. */
export async function certificateAttachment(db: Database, keys: KeyRing, id: string, origin: string): Promise<Pdf | null> {
  return certificatePdf({ caller: { kind: "system", job: "email" }, db, keys }, id, origin);
}

/** CRT-9, ACC-7: every valid certificate for an event or programme in one PDF, for admins. Logged as a bulk export. */
export async function certificatesBatchPdf(ctx: DataContext, scope: Scope, origin: string): Promise<Pdf | null> {
  requirePermission(ctx.caller, "certificates.export");
  const { db, keys, caller } = resolve(ctx);
  const rows = await db.select().from(certificates).where(and(scopeWhere(scope), isNull(certificates.revokedAt))).orderBy(asc(certificates.issuedAt));
  if (!rows.length) return null;
  const dataKeys = await loadDataKeys(db, keys, [...new Set(rows.map((r) => r.personId))]);
  const contents = rows.flatMap((r) => {
    const key = dataKeys.get(r.personId);
    return key ? [contentOf(r, decryptField(key, nameRef(r.id), r.fullName))] : [];
  });
  await appendAudit(db, caller, "export.bulk", "certificates", scopeSubject(scope)[1], { records: contents.length });
  return { filename: `certificates-${slug(rows[0]!.activity)}.pdf`, pdf: await renderCertificates(contents, await certificateStyle(db, origin)) };
}

/** CRT-10: a design with sample text, for admins choosing one. */
export async function previewPdf(ctx: DataContext, design: (typeof DESIGNS)[number], origin: string): Promise<Buffer> {
  requirePermission(ctx.caller, "settings.update");
  const { db } = resolve(ctx);
  const style = await certificateStyle(db, origin);
  return renderCertificates([SAMPLE], { ...style, design, verifyUrl: () => `${origin}/verify/${SAMPLE.number}` });
}

// ---- verification (CRT-7) -----------------------------------------------------------

export type Verification =
  | { state: "off" }
  | { state: "not-valid" }
  | { state: "valid"; organisation: string; name: string; activity: string; kind: "event" | "programme"; from: string; to: string; minutes: number; sessions: number | null };

/** CRT-7, CRT-8: what the public verification page shows, while it's on. Unknown and revoked look the same. */
export async function verifyCertificate(ctx: Pick<DataContext, "db" | "keys">, number: string): Promise<Verification> {
  const { db, keys } = resolve({ ...ctx, caller: { kind: "system", job: "verify" } });
  const [s] = await db.select({ on: settings.certificateVerification, organisation: settings.organisationName }).from(settings).where(eq(settings.id, 1));
  if (!s?.on) return { state: "off" };
  if (!/^[A-Z2-7]{26}$/.test(number)) return { state: "not-valid" };
  const [row] = await db.select().from(certificates).where(eq(certificates.number, number));
  if (!row || row.revokedAt) return { state: "not-valid" };
  const key = await loadDataKey(db, keys, row.personId);
  await appendAudit(db, null, "certificate.verify", "certificate", row.id, { records: 1 });
  return { state: "valid", organisation: demoName(s.organisation), name: decryptField(key, nameRef(row.id), row.fullName), activity: row.activity, kind: row.kind, from: row.fromDate, to: row.toDate, minutes: row.minutes, sessions: row.sessions };
}

// ---- settings (CRT-4, CRT-7, CRT-10) -------------------------------------------------

export const certificateSettingsInput = z.object({
  design: z.enum(DESIGNS),
  signatoryName: z.string().trim().max(100).default(""),
  signatoryTitle: z.string().trim().max(100).default(""),
  verification: z.enum(["on", "off"]).default("off"),
});

export async function updateCertificateSettings(ctx: DataContext, input: z.input<typeof certificateSettingsInput>) {
  requirePermission(ctx.caller, "settings.update");
  const v = certificateSettingsInput.parse(input);
  const db = resolveDb(ctx);
  await db.transaction(async (tx) => {
    await tx
      .update(settings)
      .set({ certificateDesign: v.design, signatoryName: v.signatoryName, signatoryTitle: v.signatoryTitle, certificateVerification: v.verification === "on", updatedAt: new Date() })
      .where(eq(settings.id, 1));
    await appendAudit(tx, ctx.caller, "certificates.settings", "settings", "1");
  });
}

export async function hasSignature(ctx: DataContext): Promise<boolean> {
  requirePermission(ctx.caller, "settings.update");
  const [row] = await resolveDb(ctx).select({ id: certificateSignature.id }).from(certificateSignature).where(eq(certificateSignature.id, 1));
  return Boolean(row);
}

export type SignatureProblem = "empty" | "too-big" | "type";

/** CRT-4: the signature image, re-encoded as PNG so nothing else from the file is kept. */
export async function setSignature(ctx: DataContext, bytes: Uint8Array): Promise<SignatureProblem | null> {
  requirePermission(ctx.caller, "settings.update");
  if (!bytes.length) return "empty";
  if (bytes.length > MAX_LOGO_BYTES) return "too-big";
  if (!sniffLogo(bytes)) return "type";
  const png = await encodeSignature(bytes);
  if (!png) return "type";
  const db = resolveDb(ctx);
  await db.transaction(async (tx) => {
    await tx
      .insert(certificateSignature)
      .values({ id: 1, data: png, updatedAt: new Date() })
      .onConflictDoUpdate({ target: certificateSignature.id, set: { data: png, updatedAt: new Date() } });
    await appendAudit(tx, ctx.caller, "certificates.signature", "settings", "1");
  });
  return null;
}

export async function removeSignature(ctx: DataContext) {
  requirePermission(ctx.caller, "settings.update");
  const db = resolveDb(ctx);
  await db.transaction(async (tx) => {
    await tx.delete(certificateSignature).where(eq(certificateSignature.id, 1));
    await appendAudit(tx, ctx.caller, "certificates.signature-removed", "settings", "1");
  });
}
