import { eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, test } from "vitest";
import { decryptField } from "@/crypto/envelope";
import { checkDemoMarker, DemoMarkerError } from "@/data/demo";
import { seedDemo, wipeDemo } from "@/data/demo-seed";
import { loadDataKeys } from "@/data/keys";
import { personRef } from "@/data/people";
import { certificates, emailOutbox, feedback, followUps, people, settings } from "@/data/schema";
import { getSettings } from "@/data/settings";
import { mailConfigFromEnv } from "@/email/transport";
import { owner, reset, testKeys } from "./env";
import { ORIGIN, app } from "./helpers";

const keys = testKeys();
const was = process.env.VMS_DEMO;

beforeEach(async () => {
  await reset();
  process.env.VMS_DEMO = "1";
});
afterEach(() => {
  if (was === undefined) delete process.env.VMS_DEMO;
  else process.env.VMS_DEMO = was;
});
afterAll(() => app.pool.end());

async function names() {
  const rows = await app.db.select().from(people).where(eq(people.kind, "volunteer"));
  const dataKeys = await loadDataKeys(app.db, keys, rows.map((r) => r.id));
  return rows.map((r) => ({ id: r.id, name: decryptField(dataKeys.get(r.id)!, personRef("full_name", r.id), r.fullName), email: decryptField(dataKeys.get(r.id)!, personRef("email", r.id), r.email) }));
}

describe("DEMO-2, DEMO-6: the demo's data", () => {
  test("DEMO-2: the seed fills every feature with made-up people on .test, marks the database, and leaves the inbox empty", async () => {
    const s = await seedDemo(owner.db, keys, ORIGIN);
    expect(s.volunteers).toBe(40);
    expect(s.events).toBe(29);
    expect(s.attendances).toBeGreaterThan(150);
    expect(s.sessions).toBeGreaterThan(10);
    expect(s.certificates).toBeGreaterThan(5);
    expect(s.ratings).toBeGreaterThan(3);
    // ENG-4: the regulars the seed made stop coming are listed (the fixed seed adds one more, by chance).
    const listed = new Set((await app.db.select({ personId: followUps.personId }).from(followUps)).map((r) => r.personId));
    const listedNames = (await names()).filter((p) => listed.has(p.id)).map((p) => p.name);
    expect(listedNames).toEqual(expect.arrayContaining(["Tom Becker", "Priya Nair", "Yuki Mori"]));
    expect(s.followUps).toBe(listed.size);
    const [row] = await app.db.select().from(settings);
    expect(row).toMatchObject({ demo: true, organisationName: "The Giving Charity (Demo)", certificateVerification: true });
    for (const p of await names()) expect(p.email).toMatch(/@volunteers\.test$/);
    expect(await app.db.select().from(emailOutbox)).toEqual([]);
    expect((await app.db.select().from(certificates)).length).toBe(s.certificates);
    expect((await app.db.select().from(feedback)).length).toBe(s.ratings);
    // No admin: the person trying the demo makes one with the first-run link.
    expect(await app.db.select().from(people).where(eq(people.role, "admin"))).toEqual([]);
  });

  test("DEMO-2, DEMO-6: a reset empties it and seeds the same people again", async () => {
    await seedDemo(owner.db, keys, ORIGIN);
    const first = (await names()).map((p) => p.name).sort();
    await wipeDemo(owner.db);
    expect(await app.db.select().from(people)).toEqual([]);
    await seedDemo(owner.db, keys, ORIGIN);
    expect((await names()).map((p) => p.name).sort()).toEqual(first);
  });

  test("DEMO-6: neither runs unless VMS_DEMO=1", async () => {
    delete process.env.VMS_DEMO;
    await expect(seedDemo(owner.db, keys, ORIGIN)).rejects.toThrow("isn't a demo");
    await expect(wipeDemo(owner.db)).rejects.toThrow("isn't a demo");
  });
});

describe("DEMO-3, DEMO-4, DEMO-5: a demo stays a demo", () => {
  test("DEMO-5: a real installation won't start on a demo's database", async () => {
    await checkDemoMarker(app.db, {});
    await owner.db.execute(sql`UPDATE settings SET demo = true`);
    await expect(checkDemoMarker(app.db, {})).rejects.toBeInstanceOf(DemoMarkerError);
    await checkDemoMarker(app.db, { VMS_DEMO: "1" });
  });

  test("DEMO-3: a demo sends email only to its test inbox", () => {
    const base = { SMTP_HOST: "smtp.example.org", SMTP_PORT: "587", MAIL_FROM: "a@b.test", VMS_DEMO: "1" };
    expect(() => mailConfigFromEnv(base)).toThrow("only to its test inbox");
    expect(mailConfigFromEnv({ ...base, SMTP_HOST: "mailpit", SMTP_TLS: "off" })).toMatchObject({ host: "mailpit" });
    expect(mailConfigFromEnv({ ...base, VMS_DEMO: undefined })).toMatchObject({ host: "smtp.example.org" });
  });

  test("DEMO-4: the organisation's name keeps \"Demo\", whatever a setting says", async () => {
    await owner.db.execute(sql`UPDATE settings SET organisation_name = 'Harbour Food Bank'`);
    expect((await getSettings({ caller: { kind: "system", job: "test" }, db: app.db })).organisationName).toBe("Harbour Food Bank (Demo)");
    delete process.env.VMS_DEMO;
    expect((await getSettings({ caller: { kind: "system", job: "test" }, db: app.db })).organisationName).toBe("Harbour Food Bank");
  });
});
