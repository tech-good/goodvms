import { sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, test } from "vitest";
import { codeAt, currentStep } from "@/auth/totp";
import type { Caller } from "@/access/roles";
import { people, recoveryCodes, sessions } from "@/data/schema";
import { lookupSession } from "@/data/sessions";
import {
  acceptInvitation,
  changePassword,
  changeRole,
  completeEnrolment,
  createFirstAdminLink,
  enrolment,
  finishTeamSignIn,
  firstAdminLinkIsValid,
  inviteTeamMember,
  listTeam,
  regenerateRecoveryCodes,
  setTeamMemberSuspended,
  setUpFirstAdmin,
  signOutEveryone,
  startTeamSignIn,
  stepUp,
} from "@/data/team";
import { reset, testKeys } from "./env";
import { META, ORIGIN, age, app, forgetLastStep, queued, tokenOf } from "./helpers";

const keys = testKeys();
const ctx = { db: app.db, keys };
const device = { deviceId: "device-one", description: "Firefox on Linux" };
const PASSWORD = "harbour lanterns at dusk";

async function firstAdmin(email = "rosa@example.org") {
  const link = await createFirstAdminLink(ctx, ORIGIN);
  const result = await setUpFirstAdmin(ctx, { token: tokenOf(link!), fullName: "Rosa Mendes", email, password: PASSWORD });
  if (!("attempt" in result)) throw new Error(JSON.stringify(result));
  const { secret } = (await enrolment(ctx, result.attempt))!;
  const done = await completeEnrolment(ctx, result.attempt, codeAt(secret, currentStep()), META, device);
  if (!("session" in done)) throw new Error(JSON.stringify(done));
  const info = await lookupSession(app.db, done.session);
  const caller: Caller = { kind: "person", personId: info!.personId, role: "admin", steppedUpAt: new Date() };
  return { ...done, secret, personId: info!.personId, caller };
}

beforeEach(reset);
afterAll(() => app.pool.end());

describe("The first admin: no default accounts", () => {
  test("STF-1: the install's link creates the first admin, who must set up an authenticator app", async () => {
    const admin = await firstAdmin();
    expect(admin.recoveryCodes).toHaveLength(10);
    expect(await lookupSession(app.db, admin.session)).toMatchObject({ role: "admin", kind: "team" });
    const [row] = await app.db.select().from(people);
    expect(row).toMatchObject({ status: "active", role: "admin" });
    expect(row!.passwordHash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
  });

  test("STF-1: no set-up link is issued, and an old one stops working, once an admin exists", async () => {
    const link = await createFirstAdminLink(ctx, ORIGIN);
    await firstAdmin();
    expect(await createFirstAdminLink(ctx, ORIGIN)).toBeNull();
    expect(await firstAdminLinkIsValid(ctx, tokenOf(link!))).toBe(false);
  });

  test("AUTH-2: common and guessable passwords are refused, without composition rules", async () => {
    const link = await createFirstAdminLink(ctx, ORIGIN);
    const base = { token: tokenOf(link!), fullName: "Rosa Mendes", email: "rosa@example.org" };
    expect(await setUpFirstAdmin(ctx, { ...base, password: "short" })).toEqual({ problem: "too-short" });
    expect(await setUpFirstAdmin(ctx, { ...base, password: "Password123" })).toEqual({ problem: "common" });
    expect(await setUpFirstAdmin(ctx, { ...base, password: "rosa-mendes-2026" })).toEqual({ problem: "common" });
    expect(await setUpFirstAdmin(ctx, { ...base, password: "lowercase only phrase" })).toHaveProperty("attempt");
  });

  test("AUTH-3: enrolment needs a correct code from the app; five wrong ones end it", async () => {
    const link = await createFirstAdminLink(ctx, ORIGIN);
    const r = await setUpFirstAdmin(ctx, { token: tokenOf(link!), fullName: "Rosa Mendes", email: "rosa@example.org", password: PASSWORD });
    const attempt = (r as { attempt: string }).attempt;
    await enrolment(ctx, attempt);
    for (let i = 0; i < 4; i++) expect(await completeEnrolment(ctx, attempt, "000000", META, device)).toEqual({ error: "wrong-code" });
    expect(await completeEnrolment(ctx, attempt, "000000", META, device)).toEqual({ error: "expired" });
  });
});

describe("AUTH-1, AUTH-4, AUTH-6, AUTH-7, AUTH-9: team sign-in", () => {
  test("AUTH-1: a password, then a code from the app", async () => {
    const admin = await firstAdmin();
    const step = await startTeamSignIn(ctx, "rosa@example.org", PASSWORD);
    expect(step).toHaveProperty("attempt");
    const done = await finishTeamSignIn(ctx, (step as { attempt: string }).attempt, codeAt(admin.secret, currentStep() + 1), META, device);
    expect(done).toMatchObject({ newDevice: false });
  });

  test("AUTH-1: a wrong password or unknown address get the same answer", async () => {
    await firstAdmin();
    expect(await startTeamSignIn(ctx, "rosa@example.org", "wrong password here")).toEqual({ error: "wrong" });
    expect(await startTeamSignIn(ctx, "nobody@example.org", PASSWORD)).toEqual({ error: "wrong" });
  });

  test("AUTH-4: a code can't be used twice", async () => {
    const admin = await firstAdmin();
    // Enrolment used the current step.
    const step = (await startTeamSignIn(ctx, "rosa@example.org", PASSWORD)) as { attempt: string };
    expect(await finishTeamSignIn(ctx, step.attempt, codeAt(admin.secret, currentStep()), META, device)).toEqual({ error: "wrong-code" });
    expect(await finishTeamSignIn(ctx, step.attempt, codeAt(admin.secret, currentStep() + 2), META, device)).toEqual({ error: "wrong-code" });
    expect(await finishTeamSignIn(ctx, step.attempt, codeAt(admin.secret, currentStep() + 1), META, device)).toHaveProperty("session");
  });

  test("AUTH-6: five wrong codes end the attempt; ten failures lock the account for 15 minutes", async () => {
    const admin = await firstAdmin();
    const step = (await startTeamSignIn(ctx, "rosa@example.org", PASSWORD)) as { attempt: string };
    for (let i = 0; i < 4; i++) await finishTeamSignIn(ctx, step.attempt, "000000", META, device);
    expect(await finishTeamSignIn(ctx, step.attempt, "000000", META, device)).toEqual({ error: "expired" });

    for (let i = 0; i < 4; i++) await startTeamSignIn(ctx, "rosa@example.org", "wrong password here");
    expect(await startTeamSignIn(ctx, "rosa@example.org", "wrong password here")).toEqual({ error: "locked" });
    expect(await startTeamSignIn(ctx, "rosa@example.org", PASSWORD)).toEqual({ error: "locked" });

    await age("people", "locked_until", "16 minutes", sql`id = ${admin.personId}`);
    expect(await startTeamSignIn(ctx, "rosa@example.org", PASSWORD)).toHaveProperty("attempt");
  });

  test("AUTH-7: a recovery code works once, and its use is emailed", async () => {
    const admin = await firstAdmin();
    const code = admin.recoveryCodes[0]!;
    const step = (await startTeamSignIn(ctx, "rosa@example.org", PASSWORD)) as { attempt: string };
    expect(await finishTeamSignIn(ctx, step.attempt, code.toUpperCase(), META, device)).toHaveProperty("session");
    expect(await queued(keys, admin.personId)).toContainEqual(expect.objectContaining({ template: "recovery-code-used", payload: { remaining: 9 } }));
    const again = (await startTeamSignIn(ctx, "rosa@example.org", PASSWORD)) as { attempt: string };
    expect(await finishTeamSignIn(ctx, again.attempt, code, META, device)).toEqual({ error: "wrong-code" });
    const rows = await app.db.select().from(recoveryCodes);
    expect(rows.every((r) => !admin.recoveryCodes.includes(r.codeHash))).toBe(true);
  });

  test("AUTH-9: signing in from a new device sends an email; a known one doesn't", async () => {
    const admin = await firstAdmin();
    await forgetLastStep(admin.personId);
    let step = (await startTeamSignIn(ctx, "rosa@example.org", PASSWORD)) as { attempt: string };
    expect(await finishTeamSignIn(ctx, step.attempt, codeAt(admin.secret, currentStep()), META, { deviceId: "device-two", description: "Safari on iPhone" })).toMatchObject({ newDevice: true });
    expect(await queued(keys, admin.personId)).toContainEqual(expect.objectContaining({ template: "new-device", payload: { device: "Safari on iPhone" } }));
    await forgetLastStep(admin.personId);
    step = (await startTeamSignIn(ctx, "rosa@example.org", PASSWORD)) as { attempt: string };
    expect(await finishTeamSignIn(ctx, step.attempt, codeAt(admin.secret, currentStep()), META, device)).toMatchObject({ newDevice: false });
  });
});

describe("SESS-1, SESS-2, SESS-5, SESS-6: team sessions", () => {
  test("SESS-1: a team session ends after 30 minutes idle, and 8 hours after sign-in", async () => {
    const admin = await firstAdmin();
    await age("sessions", "last_active_at", "29 minutes");
    expect(await lookupSession(app.db, admin.session)).toBeTruthy();
    await age("sessions", "last_active_at", "31 minutes");
    expect(await lookupSession(app.db, admin.session)).toBeNull();

    const again = await firstAdminSession(admin);
    await age("sessions", "created_at", "8 hours 1 minute");
    expect(await lookupSession(app.db, again)).toBeNull();
  });

  test("SESS-2, SESS-5: a fresh code refreshes the step-up time and replaces the session ID", async () => {
    const admin = await firstAdmin();
    await age("sessions", "last_step_up_at", "20 minutes");
    expect(await stepUp({ caller: admin.caller, db: app.db, keys }, admin.session, "000000")).toEqual({ error: "wrong-code" });
    const result = await stepUp({ caller: admin.caller, db: app.db, keys }, admin.session, codeAt(admin.secret, currentStep() + 1));
    const next = (result as { session: string }).session;
    expect(await lookupSession(app.db, admin.session)).toBeNull();
    const info = await lookupSession(app.db, next);
    expect(Date.now() - info!.steppedUpAt.getTime()).toBeLessThan(5_000);
  });

  test("SESS-6: an admin signs everyone else out", async () => {
    const admin = await firstAdmin();
    const other = await firstAdminSession(admin);
    await signOutEveryone({ caller: admin.caller, db: app.db, keys }, admin.session);
    expect(await lookupSession(app.db, other)).toBeNull();
    expect(await lookupSession(app.db, admin.session)).toBeTruthy();
  });

  test("ENC-1: session IP addresses and devices are encrypted", async () => {
    await firstAdmin();
    const [row] = await app.db.select().from(sessions);
    expect(row!.ip).toMatch(/^f1\./);
    expect(row!.device).toMatch(/^f1\./);
  });
});

async function firstAdminSession(admin: { personId: string; secret: Uint8Array }) {
  await forgetLastStep(admin.personId);
  const step = (await startTeamSignIn(ctx, "rosa@example.org", PASSWORD)) as { attempt: string };
  return ((await finishTeamSignIn(ctx, step.attempt, codeAt(admin.secret, currentStep()), META, device)) as { session: string }).session;
}

describe("STF-2, STF-4, STF-5, AUTH-8: managing the team", () => {
  async function invite(admin: { caller: Caller }, email: string, role: "admin" | "staff" | "viewer") {
    await inviteTeamMember({ caller: admin.caller, db: app.db, keys }, { email, fullName: "Kofi Mensah", role }, ORIGIN);
    const mail = (await queued(keys)).filter((m) => m.template === "invitation").at(-1)!;
    const accepted = await acceptInvitation(ctx, { token: tokenOf(mail.payload.link), password: PASSWORD });
    const attempt = (accepted as { attempt: string }).attempt;
    const { secret } = (await enrolment(ctx, attempt))!;
    const done = await completeEnrolment(ctx, attempt, codeAt(secret, currentStep()), META, device);
    return { ...(done as { session: string }), personId: mail.personId, secret };
  }

  test("STF-2, STF-5: an invited member sets a password and app; every admin is told", async () => {
    const admin = await firstAdmin();
    const kofi = await invite(admin, "kofi@example.org", "staff");
    expect(await lookupSession(app.db, kofi.session)).toMatchObject({ role: "staff" });
    expect(await queued(keys, admin.personId)).toContainEqual(expect.objectContaining({ template: "admin-team-member-added", payload: { role: "staff" } }));
    expect((await listTeam({ caller: admin.caller, db: app.db, keys })).map((m) => [m.email, m.role, m.status])).toEqual([
      ["kofi@example.org", "staff", "active"],
      ["rosa@example.org", "admin", "active"],
    ]);
  });

  test("STF-2: an invitation expires after 72 hours", async () => {
    const admin = await firstAdmin();
    await inviteTeamMember({ caller: admin.caller, db: app.db, keys }, { email: "kofi@example.org", fullName: "Kofi", role: "staff" }, ORIGIN);
    const mail = (await queued(keys)).find((m) => m.template === "invitation")!;
    await age("auth_tokens", "expires_at", "73 hours");
    expect(await acceptInvitation(ctx, { token: tokenOf(mail.payload.link), password: PASSWORD })).toEqual({ error: "invalid-link" });
  });

  test("STF-2: only admins invite", async () => {
    const admin = await firstAdmin();
    const kofi = await invite(admin, "kofi@example.org", "staff");
    const staff: Caller = { kind: "person", personId: kofi.personId, role: "staff", steppedUpAt: new Date() };
    await expect(inviteTeamMember({ caller: staff, db: app.db, keys }, { email: "x@example.org", fullName: "X", role: "admin" }, ORIGIN)).rejects.toThrow("permission");
    await expect(listTeam({ caller: staff, db: app.db, keys })).rejects.toThrow("permission");
  });

  test("STF-4: the last admin can't be demoted or suspended", async () => {
    const admin = await firstAdmin();
    const c = { caller: admin.caller, db: app.db, keys };
    expect(await changeRole(c, admin.personId, "staff")).toEqual({ error: "last-admin" });
    const kofi = await invite(admin, "kofi@example.org", "admin");
    expect(await setTeamMemberSuspended(c, admin.personId, true)).toEqual({ error: "self" });
    expect(await changeRole(c, admin.personId, "staff")).toBeNull();
    expect(await changeRole(c, kofi.personId, "viewer")).toEqual({ error: "last-admin" });
  });

  test("STF-5: making someone an admin emails every admin", async () => {
    const admin = await firstAdmin();
    const kofi = await invite(admin, "kofi@example.org", "viewer");
    await changeRole({ caller: admin.caller, db: app.db, keys }, kofi.personId, "admin");
    expect(await queued(keys, admin.personId)).toContainEqual(expect.objectContaining({ template: "admin-made-admin" }));
  });

  test("STF-1: suspending a member ends their sessions at once", async () => {
    const admin = await firstAdmin();
    const kofi = await invite(admin, "kofi@example.org", "staff");
    await setTeamMemberSuspended({ caller: admin.caller, db: app.db, keys }, kofi.personId, true);
    expect(await lookupSession(app.db, kofi.session)).toBeNull();
    expect(await startTeamSignIn(ctx, "kofi@example.org", PASSWORD)).toEqual({ error: "wrong" });
  });

  test("AUTH-8: changing a password needs the current one, ends other sessions, and tells the member and the admins", async () => {
    const admin = await firstAdmin();
    const kofi = await invite(admin, "kofi@example.org", "staff");
    const caller: Caller = { kind: "person", personId: kofi.personId, role: "staff", steppedUpAt: new Date() };
    const other = await (async () => {
      await forgetLastStep(kofi.personId);
      const s = (await startTeamSignIn(ctx, "kofi@example.org", PASSWORD)) as { attempt: string };
      return ((await finishTeamSignIn(ctx, s.attempt, codeAt(kofi.secret, currentStep()), META, device)) as { session: string }).session;
    })();
    const c = { caller, db: app.db, keys };
    expect(await changePassword(c, { current: "not it at all", next: "a new long phrase", sessionToken: kofi.session })).toEqual({ error: "wrong-password" });
    expect(await changePassword(c, { current: PASSWORD, next: "a new long phrase", sessionToken: kofi.session })).toBeNull();
    expect(await lookupSession(app.db, other)).toBeNull();
    expect(await lookupSession(app.db, kofi.session)).toBeTruthy();
    expect(await queued(keys, kofi.personId)).toContainEqual(expect.objectContaining({ template: "security-change", payload: { change: "password" } }));
    expect(await queued(keys, admin.personId)).toContainEqual(expect.objectContaining({ template: "admin-security-change" }));
  });

  test("AUTH-7: new recovery codes replace the old ones", async () => {
    const admin = await firstAdmin();
    const codes = await regenerateRecoveryCodes({ caller: admin.caller, db: app.db, keys });
    expect(codes).toHaveLength(10);
    const step = (await startTeamSignIn(ctx, "rosa@example.org", PASSWORD)) as { attempt: string };
    expect(await finishTeamSignIn(ctx, step.attempt, admin.recoveryCodes[0]!, META, device)).toEqual({ error: "wrong-code" });
    expect(await finishTeamSignIn(ctx, step.attempt, codes[0]!, META, device)).toHaveProperty("session");
  });
});
