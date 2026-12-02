import { asc, eq, sql } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeEach, describe, expect, test } from "vitest";
import type { Caller } from "@/access/roles";
import {
  certificatePdf,
  certificatesBatchPdf,
  issueEventCertificates,
  issueProgrammeCertificates,
  listCertificates,
  myCertificates,
  revokeCertificate,
  sendCertificates,
  setSignature,
  updateCertificateSettings,
  verifyCertificate,
} from "@/data/certificates";
import { addRole, createEvent, getTeamEvent, signUpForRole, updateEvent, type EventInput } from "@/data/events";
import { addMember, markSession } from "@/data/members";
import { markAttendance } from "@/data/participation";
import { createPerson } from "@/data/people";
import { eraseOwnAccount } from "@/data/privacy";
import { createProgramme, type ProgrammeInput } from "@/data/programmes";
import { auditLog, certificates, eventSignups, programmeSessions } from "@/data/schema";
import { toLocal } from "@/domain/events";
import { createTransport } from "@/email/transport";
import { sendDueEmails } from "@/worker/email";
import { clearMailpit, MAILPIT_API, MAILPIT_SMTP_PORT, owner, reset, testKeys } from "./env";
import { ORIGIN, app, queued, system } from "./helpers";

const keys = testKeys();
const admin: Caller = { kind: "person", personId: crypto.randomUUID(), role: "admin", steppedUpAt: new Date() };
const staff: Caller = { kind: "person", personId: crypto.randomUUID(), role: "staff", steppedUpAt: new Date() };
const viewer: Caller = { kind: "person", personId: crypto.randomUUID(), role: "viewer", steppedUpAt: new Date() };
const as = (caller: Caller) => ({ caller, db: app.db, keys });
const soon = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
const base: EventInput = { title: "Food drive", description: "Sort donations.", date: soon, startTime: "09:00", endTime: "12:00", location: "Hall", tags: "", visibility: "public" };

async function volunteer(name: string) {
  const { id } = await createPerson(as(system), { kind: "volunteer", role: "volunteer", email: `${name.toLowerCase()}@example.org`, fullName: name });
  return { kind: "person", personId: id, role: "volunteer", steppedUpAt: new Date(), email: `${name.toLowerCase()}@example.org` } as Caller & { personId: string; email: string };
}
type Volunteer = Awaited<ReturnType<typeof volunteer>>;

/** An event that ended yesterday, with these volunteers attended and the rest no-shows. */
async function pastEvent(attended: Volunteer[], noShows: Volunteer[] = []) {
  const id = await createEvent(as(staff), base);
  await addRole(as(staff), id, { name: "Sorter", capacity: 10 });
  const roleId = (await getTeamEvent(as(staff), id))!.roles[0]!.id;
  for (const v of [...attended, ...noShows]) await signUpForRole(as(v), roleId, ORIGIN);
  await owner.db.execute(sql`UPDATE events SET starts_at = now() - interval '27 hours', ends_at = now() - interval '24 hours' WHERE id = ${id}`);
  for (const s of await app.db.select().from(eventSignups).where(eq(eventSignups.eventId, id))) {
    const yes = attended.some((v) => v.personId === s.personId);
    expect(await markAttendance(as(staff), s.id, yes ? "attended" : "no-show")).toBe("marked");
  }
  return id;
}

beforeEach(async () => {
  await reset();
  await clearMailpit();
});
afterAll(() => app.pool.end());

describe("CRT-1, CRT-3: certificates for an event", () => {
  test("CRT-1, CRT-3: staff create one for each volunteer marked attended, once; nothing is sent until they send", async () => {
    const amina = await volunteer("Amina");
    const kofi = await volunteer("Kofi");
    const lena = await volunteer("Lena");
    const id = await pastEvent([amina, kofi], [lena]);
    expect(await issueEventCertificates(as(staff), id)).toEqual({ issued: 2 });
    expect(await issueEventCertificates(as(staff), id)).toEqual({ issued: 0 });
    const list = await listCertificates(as(staff), { eventId: id });
    expect(list.map((c) => [c.name, c.minutes, c.from === c.to, c.sentAt])).toEqual([
      ["Amina", 180, true, null],
      ["Kofi", 180, true, null],
    ]);
    expect((await queued(keys)).filter((m) => m.template === "certificate")).toHaveLength(0);

    expect(await sendCertificates(as(staff), { eventId: id }, ORIGIN)).toBe(2);
    expect(await sendCertificates(as(staff), { eventId: id }, ORIGIN)).toBe(0);
    expect((await queued(keys, amina.personId)).filter((m) => m.template === "certificate")).toMatchObject([{ payload: { activity: "Food drive", link: `${ORIGIN}/me#certificates` } }]);
  });

  test("CRT-4: a certificate keeps what it said when the event is edited later", async () => {
    const amina = await volunteer("Amina");
    const id = await pastEvent([amina]);
    await issueEventCertificates(as(staff), id);
    await updateEvent(as(staff), id, { ...base, title: "Renamed drive" }, ORIGIN);
    const [row] = await app.db.select().from(certificates);
    expect(row!.activity).toBe("Food drive");
  });

  test("CRT-3: the email carries the volunteer's own certificate as a PDF", async () => {
    const amina = await volunteer("Amina");
    const id = await pastEvent([amina]);
    await issueEventCertificates(as(staff), id);
    await sendCertificates(as(staff), { eventId: id }, ORIGIN);
    const transport = createTransport({ host: "127.0.0.1", port: MAILPIT_SMTP_PORT, tls: "off", from: "volunteer@localhost" });
    expect(await sendDueEmails(app.db, keys, transport, "volunteer@localhost", ORIGIN)).toBeGreaterThan(0);
    const { messages } = (await (await fetch(`${MAILPIT_API}/search?query=${encodeURIComponent("subject:certificate")}`)).json()) as { messages: { ID: string; Attachments: number }[] };
    expect(messages).toHaveLength(1);
    const message = (await (await fetch(`${MAILPIT_API}/message/${messages[0]!.ID}`)).json()) as { Attachments: { FileName: string; ContentType: string }[] };
    expect(message.Attachments).toMatchObject([{ FileName: "certificate-food-drive.pdf", ContentType: "application/pdf" }]);
  });

  test("ACC-2: viewers and volunteers can't create, list or send certificates", async () => {
    const amina = await volunteer("Amina");
    const id = await pastEvent([amina]);
    await expect(issueEventCertificates(as(viewer), id)).rejects.toThrow("permission");
    await expect(listCertificates(as(amina), { eventId: id })).rejects.toThrow("permission");
    await expect(sendCertificates(as(viewer), { eventId: id }, ORIGIN)).rejects.toThrow("permission");
  });
});

describe("CRT-2: certificates for a programme", () => {
  const TZ = "Asia/Singapore";
  const day = (offset: number) => toLocal(new Date(Date.now() + offset * 86_400_000), TZ).date;
  const programme: ProgrammeInput = {
    title: "Befriending",
    description: "Visits.",
    location: "Home",
    tags: "",
    visibility: "public",
    memberLimit: "",
    startDate: day(-5),
    startTime: "00:00",
    endTime: "01:30",
    repeat: "daily",
    interval: 1,
    days: [],
    ends: "count",
    until: "",
    count: 10,
  };

  test("CRT-2: members who attended a session between two dates each get one, with their sessions and hours", async () => {
    await owner.db.execute(sql`UPDATE settings SET time_zone = ${TZ}`);
    const amina = await volunteer("Amina");
    const kofi = await volunteer("Kofi");
    const id = await createProgramme(as(staff), programme);
    for (const v of [amina, kofi]) await addMember(as(staff), id, v.email, [], ORIGIN);
    await owner.db.execute(sql`UPDATE programme_members SET joined_at = now() - interval '9 days'`);
    const sessions = await app.db.select().from(programmeSessions).where(eq(programmeSessions.programmeId, id)).orderBy(asc(programmeSessions.startsAt));
    // Amina came to the first three sessions; Kofi to the first only, which is outside the second range.
    for (const s of sessions.slice(0, 3)) expect(await markSession(as(staff), s.id, amina.personId, "attended")).toBe("marked");
    expect(await markSession(as(staff), sessions[0]!.id, kofi.personId, "attended")).toBe("marked");

    expect(await issueProgrammeCertificates(as(staff), id, { from: day(-5), to: day(0) })).toEqual({ issued: 2 });
    expect(await issueProgrammeCertificates(as(staff), id, { from: day(-5), to: day(0) })).toEqual({ issued: 0 });
    expect(await issueProgrammeCertificates(as(staff), id, { from: day(-4), to: day(0) })).toEqual({ issued: 1 });
    const list = await listCertificates(as(staff), { programmeId: id });
    expect(list.filter((c) => c.name === "Amina").map((c) => [c.from, c.sessions, c.minutes])).toEqual(
      expect.arrayContaining([
        [day(-5), 3, 270],
        [day(-4), 2, 180],
      ]),
    );
    await expect(issueProgrammeCertificates(as(staff), id, { from: day(0), to: day(-1) })).rejects.toThrow("on or after");
  });
});

describe("CRT-6, CRT-8: downloading and revoking", () => {
  test("CRT-6: a volunteer downloads only their own certificates, once sent; staff download any, logged", async () => {
    const amina = await volunteer("Amina");
    const kofi = await volunteer("Kofi");
    const id = await pastEvent([amina, kofi]);
    await issueEventCertificates(as(staff), id);
    const [mine] = await app.db.select().from(certificates).where(eq(certificates.personId, amina.personId));
    expect(await certificatePdf(as(amina), mine!.id, ORIGIN)).toBeNull();
    expect(await myCertificates(as(amina))).toEqual([]);
    await sendCertificates(as(staff), { eventId: id }, ORIGIN);
    const pdf = await certificatePdf(as(amina), mine!.id, ORIGIN);
    expect(pdf!.pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(await myCertificates(as(amina))).toMatchObject([{ activity: "Food drive", valid: true }]);
    expect(await certificatePdf(as(kofi), mine!.id, ORIGIN)).toBeNull();
    expect(await certificatePdf(as(staff), mine!.id, ORIGIN)).not.toBeNull();
    await expect(certificatePdf(as(viewer), mine!.id, ORIGIN)).rejects.toThrow("permission");
    const logged = await app.db.select().from(auditLog).where(eq(auditLog.action, "certificate.download"));
    expect(logged).toMatchObject([{ actorId: (staff as { personId: string }).personId, records: 1 }]);
  });

  test("CRT-8: a revoked certificate stops being valid: no download, no email, and verification says not valid", async () => {
    const amina = await volunteer("Amina");
    const id = await pastEvent([amina]);
    await updateCertificateSettings(as(admin), { design: "classic", verification: "on" });
    await issueEventCertificates(as(staff), id);
    await sendCertificates(as(staff), { eventId: id }, ORIGIN);
    const [row] = await app.db.select().from(certificates);
    expect(await verifyCertificate({ db: app.db, keys }, row!.number)).toMatchObject({ state: "valid", name: "Amina", activity: "Food drive", minutes: 180 });
    expect(await revokeCertificate(as(staff), row!.id)).toEqual({ eventId: id });
    expect(await verifyCertificate({ db: app.db, keys }, row!.number)).toEqual({ state: "not-valid" });
    expect(await certificatePdf(as(amina), row!.id, ORIGIN)).toBeNull();
    expect(await myCertificates(as(amina))).toMatchObject([{ valid: false }]);
    // The email queued before the revocation goes without it, or not at all.
    const transport = createTransport({ host: "127.0.0.1", port: MAILPIT_SMTP_PORT, tls: "off", from: "volunteer@localhost" });
    await sendDueEmails(app.db, keys, transport, "volunteer@localhost", ORIGIN);
    const { messages } = (await (await fetch(`${MAILPIT_API}/search?query=${encodeURIComponent("subject:certificate")}`)).json()) as { messages: unknown[] };
    expect(messages).toHaveLength(0);
    // A new one can be issued in its place.
    expect(await issueEventCertificates(as(staff), id)).toEqual({ issued: 1 });
  });

  test("CRT-8: erasing a volunteer deletes their certificates, which then verify as not valid", async () => {
    const amina = await volunteer("Amina");
    const id = await pastEvent([amina]);
    await updateCertificateSettings(as(admin), { design: "classic", verification: "on" });
    await issueEventCertificates(as(staff), id);
    const [row] = await app.db.select().from(certificates);
    await eraseOwnAccount(as(amina));
    expect(await app.db.select().from(certificates)).toEqual([]);
    expect(await verifyCertificate({ db: app.db, keys }, row!.number)).toEqual({ state: "not-valid" });
  });
});

describe("CRT-7: the verification page", () => {
  test("CRT-7: it's off until an admin turns it on; malformed and unknown numbers are not valid", async () => {
    const amina = await volunteer("Amina");
    const id = await pastEvent([amina]);
    await issueEventCertificates(as(staff), id);
    const [row] = await app.db.select().from(certificates);
    expect(await verifyCertificate({ db: app.db, keys }, row!.number)).toEqual({ state: "off" });
    await expect(updateCertificateSettings(as(staff), { design: "classic", verification: "on" })).rejects.toThrow("permission");
    await updateCertificateSettings(as(admin), { design: "modern", signatoryName: "Rosa Mendes", signatoryTitle: "Volunteer Manager", verification: "on" });
    expect(await verifyCertificate({ db: app.db, keys }, "NOT-A-NUMBER")).toEqual({ state: "not-valid" });
    expect(await verifyCertificate({ db: app.db, keys }, "A".repeat(26))).toEqual({ state: "not-valid" });
    expect(await verifyCertificate({ db: app.db, keys }, row!.number)).toMatchObject({ state: "valid", organisation: "Harbour Food Bank" });
  });
});

describe("CRT-9, ACC-7: a batch for admins", () => {
  test("CRT-9, ACC-7: only admins download every valid certificate in one PDF, logged as a bulk export", async () => {
    const amina = await volunteer("Amina");
    const kofi = await volunteer("Kofi");
    const id = await pastEvent([amina, kofi]);
    await issueEventCertificates(as(staff), id);
    await expect(certificatesBatchPdf(as(staff), { eventId: id }, ORIGIN)).rejects.toThrow("permission");
    const batch = await certificatesBatchPdf(as(admin), { eventId: id }, ORIGIN);
    expect((batch!.pdf.toString("latin1").match(/\/Type \/Page\b/g) ?? []).length).toBe(2);
    expect(await app.db.select().from(auditLog).where(eq(auditLog.action, "export.bulk"))).toMatchObject([{ records: 2 }]);
  });
});

describe("CRT-4: the signature image", () => {
  test("CRT-4: admins upload a PNG, JPEG or WebP signature, re-encoded; anything else is refused", async () => {
    const png = await sharp({ create: { width: 300, height: 100, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
    expect(await setSignature(as(admin), png)).toBeNull();
    expect(await setSignature(as(admin), Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"))).toBe("type");
    await expect(setSignature(as(staff), png)).rejects.toThrow("permission");
  });
});
