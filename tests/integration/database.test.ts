import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, test } from "vitest";
import type { Caller } from "@/access/roles";
import { connect } from "@/data/db";
import { createPerson, erasePerson, findPersonIdByEmail, getPerson } from "@/data/people";
import { issueProgrammeCertificates } from "@/data/certificates";
import { feedbackToken, markFollowedUp, recordFeedback } from "@/data/followup";
import { addMember, adjustSessionHours, markSession } from "@/data/members";
import { createProgramme } from "@/data/programmes";
import { auditLog, dataKeys, emailOutbox, followUps, people, programmeMembers, programmeSessions, sessionAttendance } from "@/data/schema";
import { decryptField } from "@/crypto/envelope";
import { loadDataKey } from "@/data/keys";
import { publishNotice } from "@/data/settings";
import { signUpVolunteer, redeemLink } from "@/data/volunteers";
import { APP_URL, OWNER_URL, owner, reset, testKeys } from "./env";

const app = connect(APP_URL, 2);
const keys = testKeys();
const system: Caller = { kind: "system", job: "test" };
const admin: Caller = { kind: "person", personId: "00000000-0000-4000-8000-000000000001", role: "admin", steppedUpAt: new Date() };
const staff: Caller = { kind: "person", personId: "00000000-0000-4000-8000-000000000002", role: "staff", steppedUpAt: new Date() };
const ctx = (caller: Caller) => ({ caller, db: app.db, keys });

const amina = { kind: "volunteer", role: "volunteer", email: "Amina.Yusuf@example.org", fullName: "Amina Yusuf", preferredName: "Mina" } as const;

/** PostgreSQL's insufficient_privilege, which Drizzle wraps as the error's cause. */
async function refused(query: Promise<unknown>) {
  const error = await query.then(() => null, (e: { cause?: { code?: string } }) => e);
  expect(error?.cause?.code, "expected PostgreSQL to refuse with 42501").toBe("42501");
}

beforeEach(reset);
afterAll(() => app.pool.end());

describe("HRD-2: the app's database role", () => {
  test("HRD-2: the app role can't change the schema or create roles", async () => {
    await refused(app.db.execute(sql`CREATE TABLE intruder (id int)`));
    await refused(app.db.execute(sql`ALTER TABLE people ADD COLUMN extra text`));
    await refused(app.db.execute(sql`CREATE ROLE intruder`));
  });

  test("AUD-1: the app role can add audit entries but not change or delete them", async () => {
    await app.db.insert(auditLog).values({ action: "test.entry" });
    await refused(app.db.update(auditLog).set({ action: "changed" }));
    await refused(app.db.delete(auditLog));
    await refused(app.db.execute(sql`TRUNCATE audit_log`));
  });
});

describe("ENC-1, ENC-2, ENC-8: personal data is encrypted at rest", () => {
  test("ENC-8: no personal-data value appears in plaintext anywhere in the database", async () => {
    await createPerson(ctx(system), amina);
    await createPerson(ctx(system), { kind: "team", role: "staff", email: "kofi@example.org", fullName: "Kofi Mensah" });
    // Every other personal field, through the real flows.
    await owner.db.execute(sql`UPDATE settings SET profile_fields = '{"preferredName":"optional","phone":"optional","address":"optional","dateOfBirth":"optional","emergencyContacts":"optional","healthNotes":"optional","languagesSpoken":"off","skills":"off","availability":"optional"}'`);
    await publishNotice({ caller: system, db: app.db, keys }, "A privacy notice long enough to publish, for the plaintext scan's test data.");
    await signUpVolunteer({ db: app.db, keys, origin: "https://v.example.org" }, {
      email: "lena.okafor@example.org",
      noticeVersion: 1,
      olderThanConsentAge: true,
      profile: { fullName: "Lena Okafor", phone: "+447700900123", address: "12 Quayside Lane", dateOfBirth: "1988-03-14",
        ec1Name: "Tunde Okafor", ec1Phone: "+447700900456", healthNotes: "Peanut allergy", availability: "Tuesday afternoons" },
    });
    const [link] = await app.db.select().from(emailOutbox);
    const key = await loadDataKey(app.db, keys, link!.personId);
    const { link: url } = JSON.parse(decryptField(key, { table: "email_outbox", column: "payload", rowId: link!.id }, link!.payload));
    await redeemLink({ db: app.db, keys }, String(url).split("/").pop()!, { ip: "198.51.100.23", userAgent: "QuaysideBrowser/9" });
    // A programme session's adjusted hours keep their reason encrypted (HRS-2).
    const staff = { kind: "person", personId: crypto.randomUUID(), role: "staff", steppedUpAt: new Date() } as const;
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    const programmeId = await createProgramme({ caller: staff, db: app.db, keys }, { title: "Befriending", description: "Visits.", location: "Home", tags: "", visibility: "public", memberLimit: "", startDate: yesterday, startTime: "00:00", endTime: "00:30", repeat: "once", interval: 1, days: [], ends: "until", until: "", count: undefined });
    expect(await addMember({ caller: staff, db: app.db, keys }, programmeId, "lena.okafor@example.org", [], "https://v.example.org")).toBe("joined");
    const [session] = await app.db.select().from(programmeSessions).where(eq(programmeSessions.programmeId, programmeId));
    const lena = (await app.db.select({ id: programmeMembers.personId }).from(programmeMembers))[0]!.id!;
    expect(await markSession({ caller: staff, db: app.db, keys }, session!.id, lena, "attended")).toBe("marked");
    const [attendance] = await app.db.select().from(sessionAttendance);
    expect(await adjustSessionHours({ caller: staff, db: app.db, keys }, attendance!.id, 20, "Left early for the Quayside clinic")).toBe("saved");
    // A certificate keeps the volunteer's name encrypted (CRT-6).
    expect(await issueProgrammeCertificates({ caller: staff, db: app.db, keys }, programmeId, { from: yesterday, to: yesterday })).toEqual({ issued: 1 });
    // A rating's comment and a follow-up note stay encrypted too (ENG-3, ENG-5).
    expect(await recordFeedback({ db: app.db, keys }, { token: feedbackToken(keys, { kind: "s", id: attendance!.id }), rating: "great", comment: "Quayside tea was lovely" })).toBe("expired");
    await owner.db.execute(sql`UPDATE session_attendance SET thanked_at = now()`);
    expect(await recordFeedback({ db: app.db, keys }, { token: feedbackToken(keys, { kind: "s", id: attendance!.id }), rating: "great", comment: "Quayside tea was lovely" })).toBe("saved");
    const [followUp] = await owner.db.insert(followUps).values({ personId: lena, kind: "programme", programmeId, lastAttendedAt: new Date() }).returning();
    expect(await markFollowedUp({ caller: staff, db: app.db, keys }, { followUpId: followUp!.id, note: "Rang Lena about the Quayside clinic" })).toBe(true);

    // A canary in plaintext proves the scan finds what it looks for.
    await app.db.insert(auditLog).values({ action: "test.canary", details: "canary-plaintext-7f3a" });
    const plaintexts = ["Amina", "Yusuf", "Mina", "amina.yusuf@example.org", "example.org", "Kofi", "Mensah", "canary-plaintext-7f3a",
      "Lena", "Okafor", "7700900123", "Quayside Lane", "1988-03-14", "Tunde", "7700900456", "Peanut", "198.51.100.23", "QuaysideBrowser", "afternoons"];
    const hits: string[] = [];
    // Every text-like column of every table in the app's schemas.
    const columns = await app.db.execute<{ table_schema: string; table_name: string; column_name: string }>(sql`
      SELECT table_schema, table_name, column_name FROM information_schema.columns
      WHERE table_schema IN ('public', 'pgboss') AND data_type IN ('text', 'character varying', 'jsonb', 'json')`);
    expect(columns.rows.length).toBeGreaterThan(5);

    const patterns = sql.join(plaintexts.map((p) => sql`${"%" + p.toLowerCase() + "%"}`), sql`, `);
    const { db: scan, pool } = connect(OWNER_URL, 1);
    try {
      for (const { table_schema, table_name, column_name } of columns.rows) {
        const found = await scan.execute<{ n: number }>(sql`
          SELECT count(*)::int AS n FROM ${sql.identifier(table_schema)}.${sql.identifier(table_name)}
          WHERE lower(${sql.identifier(column_name)}::text) LIKE ANY (ARRAY[${patterns}])`);
        if (found.rows[0]!.n > 0) hits.push(`${table_schema}.${table_name}.${column_name}`);
      }
    } finally {
      await pool.end();
    }
    expect(hits).toEqual(["public.audit_log.details"]);
  });

  test("ENC-2: each person's fields decrypt only with their own wrapped data key", async () => {
    const { id } = await createPerson(ctx(system), amina);
    const [row] = await app.db.select().from(people);
    const [key] = await app.db.select().from(dataKeys);
    expect(row!.email).toMatch(/^f1\.1\./);
    expect(key!.wrappedKey).toMatch(/^k1\.1\./);
    expect(key!.ownerId).toBe(id);

    const person = await getPerson(ctx(staff), id);
    expect(person).toMatchObject({ email: "Amina.Yusuf@example.org", fullName: "Amina Yusuf", preferredName: "Mina" });
  });

  test("ENC-2: a value copied into another person's row doesn't decrypt", async () => {
    const a = await createPerson(ctx(system), amina);
    const b = await createPerson(ctx(system), { kind: "volunteer", role: "volunteer", email: "b@example.org", fullName: "B" });
    const [source] = await app.db.select().from(people).where(sql`${people.id} = ${a.id}`);
    await app.db.update(people).set({ fullName: source!.fullName }).where(sql`${people.id} = ${b.id}`);
    await expect(getPerson(ctx(admin), b.id)).rejects.toThrow("failed to decrypt");
  });

  test("ENC-3: people are found by email through the blind index", async () => {
    const { id } = await createPerson(ctx(system), amina);
    await expect(findPersonIdByEmail(ctx(system), "  amina.yusuf@EXAMPLE.org")).resolves.toBe(id);
    await expect(findPersonIdByEmail(ctx(system), "someone@example.org")).resolves.toBeNull();
    await expect(createPerson(ctx(system), { ...amina, email: "amina.yusuf@example.org" })).rejects.toThrow();
  });

  test("ENC-6: erasure destroys the person's data key", async () => {
    const { id } = await createPerson(ctx(system), amina);
    await erasePerson(ctx(admin), id);
    expect(await app.db.select().from(dataKeys)).toEqual([]);
    expect(await getPerson(ctx(admin), id)).toBeNull();
  });
});

describe("ACC-2: the data access layer checks permissions itself", () => {
  test("ACC-2: callers without the permission are refused before any query", async () => {
    const { id } = await createPerson(ctx(system), amina);
    await expect(createPerson(ctx(staff), amina)).rejects.toThrow("permission");
    await expect(getPerson(ctx({ kind: "anonymous" }), id)).rejects.toThrow("permission");
    await expect(erasePerson(ctx(staff), id)).rejects.toThrow("permission");
    await expect(findPersonIdByEmail(ctx(admin), amina.email)).rejects.toThrow("permission");
  });

  test("ACC-2: a volunteer may read their own record and nobody else's", async () => {
    const { id } = await createPerson(ctx(system), amina);
    const self: Caller = { kind: "person", personId: id, role: "volunteer", steppedUpAt: new Date() };
    await expect(getPerson(ctx(self), id)).resolves.toMatchObject({ fullName: "Amina Yusuf" });
    const other = await createPerson(ctx(system), { kind: "volunteer", role: "volunteer", email: "c@example.org", fullName: "C" });
    await expect(getPerson(ctx(self), other.id)).rejects.toThrow("permission");
  });

  test("ACC-6: record IDs are random version 4 UUIDs", async () => {
    const { id } = await createPerson(ctx(system), amina);
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});
