import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, test } from "vitest";
import type { Caller } from "@/access/roles";
import { processAlerts } from "@/data/alerts";
import { appendAudit, pruneAuditLog, searchAudit, verifyAuditChain } from "@/data/audit";
import { addRole, createEvent, getTeamEvent } from "@/data/events";
import { addToRoster, markAttendance } from "@/data/participation";
import { createPerson } from "@/data/people";
import { applyRetention, correctVolunteer, eraseOwnAccount, eraseVolunteer, exportAllVolunteers, exportOwnData, getVolunteer, listVolunteers, namesFor } from "@/data/privacy";
import { auditLog, dataKeys, eventRoles, eventSignups, people } from "@/data/schema";
import { publishNotice } from "@/data/settings";
import { owner, reset, testKeys } from "./env";
import { ORIGIN, app, queued, system } from "./helpers";

const keys = testKeys();
const as = (caller: Caller) => ({ caller, db: app.db, keys });

async function person(name: string, kind: "volunteer" | "team" = "volunteer", role: "volunteer" | "admin" | "staff" | "viewer" = "volunteer") {
  const { id } = await createPerson(as(system), { kind, role, email: `${name.split(" ")[0]!.toLowerCase()}@example.org`, fullName: name });
  return { kind: "person", personId: id, role, steppedUpAt: new Date() } as Caller & { personId: string };
}

beforeEach(async () => {
  await reset();
  await owner.db.execute(sql`UPDATE alert_state SET last_audit_id = (SELECT coalesce(max(id), 0) FROM audit_log)`);
});
afterAll(() => app.pool.end());

describe("PRV-4: a volunteer's own data", () => {
  test("PRV-4: the download holds their profile, consents, sign-ups and hours, and is logged", async () => {
    await publishNotice(as(system), "A privacy notice long enough to publish, for the export test's consents.");
    const amina = await person("amina");
    await owner.db.execute(sql`INSERT INTO consents (person_id, notice_version, method) VALUES (${amina.personId}, 1, 'sign-up')`);
    const staff = await person("rosa", "team", "staff");
    const eventId = await createEvent(as(staff), { title: "Beach clean-up", description: "x", date: "2026-01-10", startTime: "09:00", endTime: "11:00", location: "Beach", tags: "", visibility: "public" });
    await addRole(as(staff), eventId, { name: "Picker", capacity: 5 });
    const roleId = (await getTeamEvent(as(staff), eventId))!.roles[0]!.id;
    await addToRoster(as(staff), roleId, "amina@example.org", ORIGIN);
    const [s] = await app.db.select().from(eventSignups);
    await markAttendance(as(staff), s!.id, "attended");

    const data = await exportOwnData(as(amina));
    expect(data.profile).toMatchObject({ email: "amina@example.org", fullName: "amina" });
    expect(data.consents).toMatchObject([{ noticeVersion: 1, method: "sign-up" }]);
    expect(data.signups).toMatchObject([{ event: "Beach clean-up", role: "Picker", status: "attended", hours: 2 }]);
    expect(data.emailPreferences).toEqual({ announcements: true, thankYous: true });
    const [entry] = await app.db.select().from(auditLog).where(eq(auditLog.action, "export.self"));
    expect(entry).toMatchObject({ actorId: amina.personId, records: 1 });
    await expect(exportOwnData(as(staff))).rejects.toThrow("permission");
  });
});

describe("PRV-6, ENC-6: erasure", () => {
  test("PRV-6: a volunteer erases themselves: their data and key go, their hours stay unlinked, the log names no one", async () => {
    const amina = await person("amina");
    const [e] = (await owner.db.execute<{ id: string }>(sql`INSERT INTO events (title, description, starts_at, ends_at, time_zone, location)
      VALUES ('Old', 'x', now() - interval '3 days', now() - interval '3 days' + interval '2 hours', 'UTC', 'Here') RETURNING id`)).rows;
    const [r] = (await owner.db.execute<{ id: string }>(sql`INSERT INTO event_roles (event_id, name, capacity) VALUES (${e!.id}, 'R', 3) RETURNING id`)).rows;
    await owner.db.execute(sql`INSERT INTO event_signups (event_id, role_id, person_id, status, minutes, adjustment_reason)
      VALUES (${e!.id}, ${r!.id}, ${amina.personId}, 'attended', 120, 'f1.1.x.y')`);
    await eraseOwnAccount(as(amina));
    expect(await app.db.select().from(people).where(eq(people.id, amina.personId))).toEqual([]);
    expect(await app.db.select().from(dataKeys).where(eq(dataKeys.ownerId, amina.personId))).toEqual([]);
    expect(await app.db.select().from(eventSignups)).toMatchObject([{ personId: null, minutes: 120, adjustmentReason: null }]);
    const [entry] = await app.db.select().from(auditLog).where(eq(auditLog.action, "person.erase.self"));
    expect(entry).toMatchObject({ subjectId: amina.personId, details: null });
  });

  test("PRV-6: admins erase volunteers, not team members; staff can't erase", async () => {
    const admin = await person("rosa", "team", "admin");
    const staff = await person("kofi", "team", "staff");
    const amina = await person("amina");
    await expect(eraseVolunteer(as(staff), amina.personId)).rejects.toThrow("permission");
    expect(await eraseVolunteer(as(admin), staff.personId)).toBe(false);
    expect(await eraseVolunteer(as(admin), amina.personId)).toBe(true);
  });
});

describe("PRV-5, STF-3, ACC-7: the team's view of volunteers", () => {
  test("PRV-5: staff find volunteers by name and correct their records; every view and correction is logged", async () => {
    const staff = await person("rosa", "team", "staff");
    const amina = await person("Amina Yusuf");
    await person("Kofi Mensah");
    const found = await listVolunteers(as(staff), { query: "yusuf" });
    expect(found.volunteers.map((v) => v.name)).toEqual(["Amina Yusuf"]);
    expect(await getVolunteer(as(staff), amina.personId)).toMatchObject({ fullName: "Amina Yusuf" });
    expect(await correctVolunteer(as(staff), amina.personId, { fullName: "Amina B. Yusuf", phone: "+65 8123 4567" })).toBeNull();
    expect(await getVolunteer(as(staff), amina.personId)).toMatchObject({ fullName: "Amina B. Yusuf", phone: "+6581234567" });
    const actions = (await app.db.select().from(auditLog).where(eq(auditLog.actorId, staff.personId))).map((e) => e.action);
    expect(actions).toEqual(["volunteers.list", "person.view", "person.correct", "person.view"]);
    const viewer = await person("lena", "team", "viewer");
    await expect(listVolunteers(as(viewer))).rejects.toThrow("permission");
  });

  test("ACC-7: only admins export everyone; the export is logged with how many records it held", async () => {
    const admin = await person("rosa", "team", "admin");
    const staff = await person("kofi", "team", "staff");
    await person("amina");
    await person("lena");
    await expect(exportAllVolunteers(as(staff))).rejects.toThrow("permission");
    const data = await exportAllVolunteers(as(admin));
    expect(data.volunteers.map((v) => v.email).sort()).toEqual(["amina@example.org", "lena@example.org"]);
    const [entry] = await app.db.select().from(auditLog).where(eq(auditLog.action, "export.bulk"));
    expect(entry).toMatchObject({ actorId: admin.personId, records: 2 });
  });
});

describe("PRV-7: retention", () => {
  test("PRV-7: inactive volunteers are warned 30 days ahead, then erased; signing in withdraws the warning", async () => {
    const amina = await person("amina");
    const kofi = await person("kofi");
    await owner.db.execute(sql`UPDATE people SET last_active_at = now() - interval '23 months 5 days' WHERE id IN (${amina.personId}, ${kofi.personId})`);
    expect(await applyRetention(app.db, keys, ORIGIN)).toEqual({ warned: 2, erased: 0 });
    expect(await queued(keys, amina.personId)).toMatchObject([{ template: "retention-warning", payload: { months: 24 } }]);
    expect(await applyRetention(app.db, keys, ORIGIN)).toEqual({ warned: 0, erased: 0 });

    // Kofi signs in; Amina doesn't. A month passes.
    const { issueSession } = await import("@/data/sessions");
    await app.db.transaction((tx) => issueSession(tx, keys, kofi.personId, { ip: "", userAgent: "" }));
    await owner.db.execute(sql`UPDATE people SET last_active_at = last_active_at - interval '31 days', retention_warned_at = retention_warned_at - interval '31 days' WHERE id = ${amina.personId}`);
    expect(await applyRetention(app.db, keys, ORIGIN)).toEqual({ warned: 0, erased: 1 });
    expect((await app.db.select({ id: people.id }).from(people)).map((p) => p.id)).toEqual([kofi.personId]);
  });
});

describe("AUD-1, AUD-4, PRV-8: the audit log", () => {
  test("AUD-1: entries form a chain; altering or removing one breaks it", async () => {
    const admin = await person("rosa", "team", "admin");
    for (const a of ["one", "two", "three"]) await appendAudit(app.db, admin, `test.${a}`, "thing", a);
    expect(await verifyAuditChain(app.db)).toMatchObject({ ok: true });
    const [two] = await app.db.select().from(auditLog).where(eq(auditLog.action, "test.two"));
    await owner.db.execute(sql`UPDATE audit_log SET subject_id = 'altered' WHERE id = ${two!.id}`);
    expect(await verifyAuditChain(app.db)).toEqual({ ok: false, brokenAt: two!.id });
    await owner.db.execute(sql`DELETE FROM audit_log WHERE id = ${two!.id}`);
    expect(await verifyAuditChain(app.db)).toMatchObject({ ok: false });
  });

  test("AUD-1: concurrent entries still form one chain", async () => {
    await Promise.all(Array.from({ length: 20 }, (_, i) => appendAudit(app.db, null, `test.parallel-${i}`)));
    expect(await verifyAuditChain(app.db)).toMatchObject({ ok: true });
  });

  test("AUD-1: entries appended at once, alone and inside transactions, still form one chain, with no fork", async () => {
    await Promise.all(
      Array.from({ length: 60 }, (_, i) =>
        i % 2 ? appendAudit(app.db, null, `test.alone-${i}`) : app.db.transaction(async (tx) => {
          await tx.execute(sql`SELECT 1`);
          await appendAudit(tx, null, `test.in-tx-${i}`);
        }),
      ),
    );
    const rows = await app.db.select({ prev: auditLog.prevHash }).from(auditLog);
    expect(new Set(rows.map((r) => r.prev)).size).toBe(60);
    expect(await verifyAuditChain(app.db)).toEqual({ ok: true, checked: 60 });
  });

  test("AUD-4: pruning removes only entries past the retention period, never recent ones, and the rest still verify", async () => {
    for (const a of ["old", "new"]) await appendAudit(app.db, null, `test.${a}`);
    await owner.db.execute(sql`UPDATE audit_log SET at = now() - interval '13 months' WHERE action = 'test.old'`);
    expect(await pruneAuditLog(app.db, 12)).toBe(1);
    expect(await verifyAuditChain(app.db)).toMatchObject({ ok: true });
    await expect(pruneAuditLog(app.db, 1)).rejects.toThrow();
    await expect(app.db.execute(sql`DELETE FROM audit_log`)).rejects.toThrow();
  });

  test("PRV-8: admins see what an account did, and who touched a record", async () => {
    const admin = await person("rosa", "team", "admin");
    const staff = await person("kofi", "team", "staff");
    const amina = await person("amina");
    await getVolunteer(as(staff), amina.personId);
    await correctVolunteer(as(staff), amina.personId, { fullName: "Amina" });
    const byAccount = await searchAudit(as(admin), { actorId: staff.personId });
    expect(byAccount.entries.map((e) => e.action)).toEqual(["person.correct", "person.view"]);
    const byRecord = await searchAudit(as(admin), { subjectId: amina.personId });
    expect(byRecord.entries.every((e) => e.actorId === staff.personId)).toBe(true);
    await expect(searchAudit(as(staff), {})).rejects.toThrow("permission");
  });

  test("PRV-8: the log names its records: people by name, events by title and day, roles with their event", async () => {
    const admin = await person("rosa", "team", "admin");
    const amina = await person("amina");
    const eventId = await createEvent(as(admin), { title: "Beach clean-up", description: "Pick up litter.", date: "2026-12-05", startTime: "09:00", endTime: "12:00", location: "East Beach", tags: "", visibility: "public" });
    await addRole(as(admin), eventId, { name: "Picker", capacity: 5 });
    const [role] = await app.db.select({ id: eventRoles.id }).from(eventRoles).where(eq(eventRoles.eventId, eventId));
    const names = await namesFor(as(admin), [amina.personId, eventId, role!.id, crypto.randomUUID(), "not-an-id"]);
    expect(names.get(amina.personId)).toBe("amina");
    expect(names.get(eventId)).toMatch(/^Beach clean-up, 5 Dec 2026$/);
    expect(names.get(role!.id)).toBe("Picker, Beach clean-up");
    expect(names.size).toBe(3);
    await expect(namesFor(as(amina), [eventId])).rejects.toThrow("permission");
  });
});

describe("AUD-2: alerts to admins", () => {
  test("AUD-2: a bulk export and a settings change each alert every admin, once", async () => {
    const admin = await person("rosa", "team", "admin");
    const other = await person("ana", "team", "admin");
    await exportAllVolunteers(as(admin));
    await appendAudit(app.db, admin, "settings.update", "settings", "1");
    expect(await processAlerts(app.db, keys, ORIGIN)).toBe(2);
    expect(await processAlerts(app.db, keys, ORIGIN)).toBe(0);
    const alerts = (await queued(keys)).filter((m) => m.template === "admin-alert");
    expect(alerts.map((a) => `${a.personId}:${a.payload.kind}`).sort()).toEqual(
      [`${admin.personId}:bulk-export`, `${admin.personId}:settings-changed`, `${other.personId}:bulk-export`, `${other.personId}:settings-changed`].sort(),
    );
    expect(String(alerts[0]!.payload.link)).toMatch(new RegExp(`^${ORIGIN}/team/audit\\?actor=${admin.personId}$`));
  });

  test("AUD-2: five failed sign-ins in 15 minutes on a team account alert once", async () => {
    await person("rosa", "team", "admin");
    const staff = await person("kofi", "team", "staff");
    for (let i = 0; i < 6; i++) await appendAudit(app.db, staff.personId, "sign-in.failed-password", "person", staff.personId);
    expect(await processAlerts(app.db, keys, ORIGIN)).toBe(1);
    const volunteer = await person("amina");
    for (let i = 0; i < 6; i++) await appendAudit(app.db, volunteer.personId, "sign-in.failed-password", "person", volunteer.personId);
    expect(await processAlerts(app.db, keys, ORIGIN)).toBe(0);
  });

  test("AUD-2: an account viewing more than 200 volunteer records in an hour alerts", async () => {
    await person("rosa", "team", "admin");
    const staff = await person("kofi", "team", "staff");
    await appendAudit(app.db, staff, "roster.view", "event", "e1", { records: 150 });
    expect(await processAlerts(app.db, keys, ORIGIN)).toBe(0);
    await appendAudit(app.db, staff, "volunteers.list", undefined, undefined, { records: 60 });
    expect(await processAlerts(app.db, keys, ORIGIN)).toBe(1);
    await appendAudit(app.db, staff, "volunteers.list", undefined, undefined, { records: 60 });
    expect(await processAlerts(app.db, keys, ORIGIN)).toBe(0);
  });
});

