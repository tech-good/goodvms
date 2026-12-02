import { and, eq, gt, isNull, ne, sql } from "drizzle-orm";
import { requirePermission } from "@/access/policies";
import { ForbiddenError, type Caller } from "@/access/roles";
import { checkPassword, hashPassword, verifyPassword, type PasswordProblem } from "@/auth/password";
import { RECOVERY_CODE_COUNT, hashRecoveryCode, newRecoveryCode } from "@/auth/recovery";
import { matchTotp, newTotpSecret } from "@/auth/totp";
import { emailIndex } from "@/crypto/blind-index";
import { decryptField, encryptField, type DataKey } from "@/crypto/envelope";
import type { KeyRing } from "@/crypto/keys";
import { hashToken, newToken } from "@/crypto/tokens";
import { appendAudit } from "./audit";
import { resolve, type DataContext } from "./context";
import type { Database, Tx } from "./db";
import { loadDataKey, loadDataKeys } from "./keys";
import { INVITATION_HOURS } from "./maintenance";
import { queueEmail, queueEmailToAdmins } from "./outbox";
import { decryptPerson, insertPerson, personRef } from "./people";
import { authTokens, knownDevices, people, recoveryCodes, signInAttempts, teamFactors } from "./schema";
import { endOtherSessions, endEveryonesSessions, issueSession, rotateSession, type RequestMeta } from "./sessions";

// Team accounts: the first admin (no default accounts), invitations
// (STF-2), passwords and authenticator apps (AUTH-1 to AUTH-4), recovery
// codes (AUTH-7), lock-outs (AUTH-6), security changes (AUTH-8), new
// devices (AUTH-9), step-up (SESS-2) and roles (STF-1, STF-4, STF-5).
//
// The sign-in and set-up flows are public: they act for the installation
// and take their authority from a single-use token or a pending attempt.

type Ctx = { db?: Database; keys?: KeyRing };
const system = { kind: "system", job: "team-accounts" } as const;
const ctxOf = (ctx: Ctx) => resolve({ ...ctx, caller: system });
const minutes = (n: number) => new Date(Date.now() + n * 60_000);

export const CODE_ATTEMPT_MINUTES = 10;
export const ENROL_ATTEMPT_MINUTES = 60;
export const FIRST_ADMIN_LINK_HOURS = 24;
export const MAX_CODE_TRIES = 5; // AUTH-6
export const LOCK_AFTER_FAILURES = 10; // AUTH-6
export const LOCK_MINUTES = 15; // AUTH-6

export type DeviceInfo = { deviceId: string; description: string };

const factorRef = (personId: string, column = "totp_secret") => ({ table: "team_factors", column, rowId: personId });

// ---- single-use tokens ---------------------------------------------------

async function consumeToken(tx: Tx, token: string, purpose: "invitation" | "first-admin") {
  const [row] = await tx
    .update(authTokens)
    .set({ usedAt: new Date() })
    .where(and(eq(authTokens.tokenHash, hashToken(token)), eq(authTokens.purpose, purpose), isNull(authTokens.usedAt), gt(authTokens.expiresAt, new Date())))
    .returning();
  return row ?? null;
}

async function peekToken(db: Database, token: string, purpose: "invitation" | "first-admin") {
  const [row] = await db
    .select()
    .from(authTokens)
    .where(and(eq(authTokens.tokenHash, hashToken(token)), eq(authTokens.purpose, purpose), isNull(authTokens.usedAt), gt(authTokens.expiresAt, new Date())));
  return row ?? null;
}

async function activeAdminCount(tx: Pick<Database, "select">) {
  const [row] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(people)
    .where(and(eq(people.role, "admin"), eq(people.status, "active")));
  return row?.n ?? 0;
}

async function newAttempt(tx: Tx, personId: string, purpose: "code" | "enrol") {
  const token = newToken();
  await tx.insert(signInAttempts).values({
    idHash: hashToken(token),
    personId,
    purpose,
    expiresAt: minutes(purpose === "code" ? CODE_ATTEMPT_MINUTES : ENROL_ATTEMPT_MINUTES),
  });
  return token;
}

async function findAttempt(tx: Pick<Database, "select">, token: string, purpose: "code" | "enrol") {
  const [row] = await tx
    .select()
    .from(signInAttempts)
    .where(and(eq(signInAttempts.idHash, hashToken(token)), eq(signInAttempts.purpose, purpose), gt(signInAttempts.expiresAt, new Date())));
  return row ?? null;
}

// ---- the first admin -----------------------------------------------------

/** A link for creating the first admin, while there is none. Printed by `vms install`. */
export async function createFirstAdminLink(ctx: Ctx, origin: string): Promise<string | null> {
  const { db } = ctxOf(ctx);
  return db.transaction(async (tx) => {
    if ((await activeAdminCount(tx)) > 0) return null;
    await tx.delete(authTokens).where(eq(authTokens.purpose, "first-admin"));
    const token = newToken();
    await tx.insert(authTokens).values({ tokenHash: hashToken(token), purpose: "first-admin", expiresAt: minutes(FIRST_ADMIN_LINK_HOURS * 60) });
    return `${origin}/setup/${token}`;
  });
}

export async function firstAdminLinkIsValid(ctx: Ctx, token: string) {
  const { db } = ctxOf(ctx);
  return Boolean(await peekToken(db, token, "first-admin")) && (await activeAdminCount(db)) === 0;
}

export type SetUpResult =
  | { attempt: string }
  | { problem: PasswordProblem }
  | { error: "invalid-link" | "email-in-use" };

/** Creates the first admin, who then sets up their authenticator app. */
export async function setUpFirstAdmin(
  ctx: Ctx,
  input: { token: string; fullName: string; email: string; password: string },
): Promise<SetUpResult> {
  const { db, keys } = ctxOf(ctx);
  const problem = checkPassword(input.password, [input.email.split("@")[0]!, input.fullName]);
  if (problem) return { problem };
  const passwordHash = await hashPassword(input.password);

  return db.transaction(async (tx): Promise<SetUpResult> => {
    await tx.execute(sql`LOCK TABLE ${authTokens} IN SHARE ROW EXCLUSIVE MODE`);
    if ((await activeAdminCount(tx)) > 0) return { error: "invalid-link" };
    const used = await consumeToken(tx, input.token, "first-admin");
    if (!used) return { error: "invalid-link" };

    const [existing] = await tx.select().from(people).where(eq(people.emailIndex, emailIndex(keys, input.email)));
    if (existing && existing.status !== "invited") return { error: "email-in-use" };
    if (existing) await tx.delete(people).where(eq(people.id, existing.id));

    const { id } = await insertPerson(tx, keys, { kind: "team", role: "admin", status: "invited", email: input.email, fullName: input.fullName });
    await tx.update(people).set({ passwordHash }).where(eq(people.id, id));
    await appendAudit(tx, id, "team.first-admin", "person", id);
    return { attempt: await newAttempt(tx, id, "enrol") };
  });
}

// ---- invitations (STF-2) -------------------------------------------------

export type InviteResult = { invited: string } | { error: "email-in-use" };

export async function inviteTeamMember(
  ctx: DataContext,
  input: { email: string; fullName: string; role: "admin" | "staff" | "viewer" },
  origin: string,
): Promise<InviteResult> {
  requirePermission(ctx.caller, "team.manage");
  const { db, keys } = resolve(ctx);
  return db.transaction(async (tx): Promise<InviteResult> => {
    const [existing] = await tx.select().from(people).where(eq(people.emailIndex, emailIndex(keys, input.email)));
    if (existing && existing.status !== "invited") return { error: "email-in-use" };
    if (existing) await tx.delete(people).where(eq(people.id, existing.id));

    const { id } = await insertPerson(tx, keys, { kind: "team", role: input.role, status: "invited", email: input.email, fullName: input.fullName });
    const token = newToken();
    await tx.insert(authTokens).values({ tokenHash: hashToken(token), purpose: "invitation", personId: id, expiresAt: minutes(INVITATION_HOURS * 60) });
    await queueEmail(tx, keys, id, "invitation", { link: `${origin}/invitation/${token}`, role: input.role });
    await appendAudit(tx, ctx.caller, "team.invite", "person", id);
    return { invited: id };
  });
}

export async function invitationDetails(ctx: Ctx, token: string) {
  const { db, keys } = ctxOf(ctx);
  const row = await peekToken(db, token, "invitation");
  if (!row?.personId) return null;
  const [person] = await db.select().from(people).where(eq(people.id, row.personId));
  if (!person || person.status !== "invited") return null;
  const key = await loadDataKey(db, keys, person.id);
  return {
    fullName: decryptField(key, personRef("full_name", person.id), person.fullName),
    email: decryptField(key, personRef("email", person.id), person.email),
    role: person.role,
  };
}

/** The invited person sets their password; their authenticator app comes next. */
export async function acceptInvitation(
  ctx: Ctx,
  input: { token: string; password: string },
): Promise<{ attempt: string } | { problem: PasswordProblem } | { error: "invalid-link" }> {
  const details = await invitationDetails(ctx, input.token);
  if (!details) return { error: "invalid-link" };
  const problem = checkPassword(input.password, [details.email.split("@")[0]!, details.fullName]);
  if (problem) return { problem };
  const passwordHash = await hashPassword(input.password);

  const { db } = ctxOf(ctx);
  return db.transaction(async (tx) => {
    const used = await consumeToken(tx, input.token, "invitation");
    if (!used?.personId) return { error: "invalid-link" as const };
    await tx.update(people).set({ passwordHash }).where(and(eq(people.id, used.personId), eq(people.status, "invited")));
    await appendAudit(tx, used.personId, "team.accept-invitation", "person", used.personId);
    return { attempt: await newAttempt(tx, used.personId, "enrol") };
  });
}

// ---- setting up an authenticator app ---------------------------------------

/** The secret to show while a new team member sets up their app. Made once per enrolment. */
export async function enrolment(ctx: Ctx, attemptToken: string): Promise<{ secret: Uint8Array; email: string } | null> {
  const { db, keys } = ctxOf(ctx);
  return db.transaction(async (tx) => {
    const attempt = await findAttempt(tx, attemptToken, "enrol");
    if (!attempt) return null;
    const key = await loadDataKey(tx, keys, attempt.personId);
    const [person] = await tx.select().from(people).where(eq(people.id, attempt.personId));
    if (!person || person.status !== "invited") return null;
    const email = decryptField(key, personRef("email", person.id), person.email);

    const [factor] = await tx.select().from(teamFactors).where(eq(teamFactors.personId, person.id));
    if (factor?.enabledAt) return null;
    if (factor) return { secret: decodeSecret(key, person.id, factor.totpSecret), email };

    const secret = newTotpSecret();
    await tx.insert(teamFactors).values({ personId: person.id, totpSecret: encodeSecret(key, person.id, secret) });
    return { secret, email };
  });
}

export type EnrolResult =
  | { session: string; recoveryCodes: string[] }
  | { error: "wrong-code" | "expired" };

/** AUTH-3, AUTH-7, STF-2: confirms the app's first code, then signs the new team member in. */
export async function completeEnrolment(ctx: Ctx, attemptToken: string, code: string, meta: RequestMeta, device: DeviceInfo): Promise<EnrolResult> {
  const { db, keys } = ctxOf(ctx);
  return db.transaction(async (tx): Promise<EnrolResult> => {
    const attempt = await findAttempt(tx, attemptToken, "enrol");
    if (!attempt) return { error: "expired" };
    const personId = attempt.personId;
    const key = await loadDataKey(tx, keys, personId);
    const [factor] = await tx.select().from(teamFactors).where(eq(teamFactors.personId, personId));
    if (!factor || factor.enabledAt) return { error: "expired" };

    const step = matchTotp(decodeSecret(key, personId, factor.totpSecret), code, null);
    if (step === null) {
      const tries = attempt.failedCodes + 1;
      if (tries >= MAX_CODE_TRIES) await tx.delete(signInAttempts).where(eq(signInAttempts.idHash, attempt.idHash));
      else await tx.update(signInAttempts).set({ failedCodes: tries }).where(eq(signInAttempts.idHash, attempt.idHash));
      return { error: tries >= MAX_CODE_TRIES ? "expired" : "wrong-code" };
    }

    await tx.update(teamFactors).set({ enabledAt: new Date(), lastUsedStep: step }).where(eq(teamFactors.personId, personId));
    const [person] = await tx.update(people).set({ status: "active", confirmedAt: new Date() }).where(eq(people.id, personId)).returning();
    await tx.delete(signInAttempts).where(eq(signInAttempts.idHash, attempt.idHash));
    const codes = await replaceRecoveryCodes(tx, personId);
    await rememberDevice(tx, personId, device.deviceId);
    // STF-5: every other admin hears that a team member's account exists.
    await queueEmailToAdmins(tx, keys, "admin-team-member-added", { role: person!.role }, personId);
    await appendAudit(tx, personId, "team.enrol", "person", personId);
    return { session: await issueSession(tx, keys, personId, meta), recoveryCodes: codes };
  });
}

// ---- signing in (AUTH-1, AUTH-6) --------------------------------------------

export type PasswordStep = { attempt: string } | { error: "wrong" | "locked" };

export async function startTeamSignIn(ctx: Ctx, email: string, password: string): Promise<PasswordStep> {
  const { db, keys } = ctxOf(ctx);
  const [person] = await db.select().from(people).where(eq(people.emailIndex, emailIndex(keys, email)));
  const candidate = person?.kind === "team" && person.status === "active" ? person : null;
  const ok = await verifyPassword(candidate?.passwordHash ?? null, password);
  if (!candidate) return { error: "wrong" };
  if (candidate.lockedUntil && candidate.lockedUntil > new Date()) return { error: "locked" };

  return db.transaction(async (tx): Promise<PasswordStep> => {
    if (!ok) {
      const locked = await recordFailure(tx, candidate.id);
      await appendAudit(tx, candidate.id, "sign-in.failed-password", "person", candidate.id);
      return { error: locked ? "locked" : "wrong" };
    }
    return { attempt: await newAttempt(tx, candidate.id, "code") };
  });
}

export type CodeStep = { session: string; newDevice: boolean } | { error: "wrong-code" | "expired" | "locked" };

export async function finishTeamSignIn(ctx: Ctx, attemptToken: string, code: string, meta: RequestMeta, device: DeviceInfo): Promise<CodeStep> {
  const { db, keys } = ctxOf(ctx);
  return db.transaction(async (tx): Promise<CodeStep> => {
    const attempt = await findAttempt(tx, attemptToken, "code");
    if (!attempt) return { error: "expired" };
    const [person] = await tx.select().from(people).where(eq(people.id, attempt.personId)).for("update");
    if (!person || person.status !== "active") return { error: "expired" };
    if (person.lockedUntil && person.lockedUntil > new Date()) return { error: "locked" };

    const used = await useSecondFactor(tx, keys, person.id, code);
    if (!used) {
      const tries = attempt.failedCodes + 1;
      if (tries >= MAX_CODE_TRIES) await tx.delete(signInAttempts).where(eq(signInAttempts.idHash, attempt.idHash));
      else await tx.update(signInAttempts).set({ failedCodes: tries }).where(eq(signInAttempts.idHash, attempt.idHash));
      const locked = await recordFailure(tx, person.id);
      await appendAudit(tx, person.id, "sign-in.failed-code", "person", person.id);
      return { error: locked ? "locked" : tries >= MAX_CODE_TRIES ? "expired" : "wrong-code" };
    }

    await tx.update(people).set({ failedSignIns: 0, lockedUntil: null }).where(eq(people.id, person.id));
    await tx.delete(signInAttempts).where(eq(signInAttempts.idHash, attempt.idHash));
    const newDevice = await rememberDevice(tx, person.id, device.deviceId);
    if (newDevice) await queueEmail(tx, keys, person.id, "new-device", { device: device.description }); // AUTH-9
    await appendAudit(tx, person.id, used === "recovery" ? "sign-in.recovery-code" : "sign-in", "person", person.id);
    return { session: await issueSession(tx, keys, person.id, meta), newDevice };
  });
}

/** SESS-2, SESS-5: a fresh code for a sensitive action, and a new session ID. */
export async function stepUp(ctx: DataContext, sessionToken: string, code: string): Promise<{ session: string } | { error: "wrong-code" | "locked" }> {
  const caller = teamCaller(ctx.caller);
  const { db, keys } = resolve(ctx);
  return db.transaction(async (tx) => {
    const [person] = await tx.select().from(people).where(eq(people.id, caller.personId)).for("update");
    if (person?.lockedUntil && person.lockedUntil > new Date()) return { error: "locked" as const };
    const used = await useSecondFactor(tx, keys, caller.personId, code);
    if (!used) {
      const locked = await recordFailure(tx, caller.personId);
      return { error: locked ? ("locked" as const) : ("wrong-code" as const) };
    }
    await tx.update(people).set({ failedSignIns: 0 }).where(eq(people.id, caller.personId));
    await appendAudit(tx, caller, "sign-in.step-up", "person", caller.personId);
    return { session: await rotateSession(tx, sessionToken) };
  });
}

/** Counts a failure; at 10 in a row the account locks for 15 minutes, then unlocks by itself. Returns whether it locked. */
async function recordFailure(tx: Tx, personId: string): Promise<boolean> {
  const [row] = await tx
    .update(people)
    .set({ failedSignIns: sql`${people.failedSignIns} + 1` })
    .where(eq(people.id, personId))
    .returning({ failures: people.failedSignIns });
  if ((row?.failures ?? 0) >= LOCK_AFTER_FAILURES) {
    await tx.update(people).set({ failedSignIns: 0, lockedUntil: minutes(LOCK_MINUTES) }).where(eq(people.id, personId));
    await appendAudit(tx, personId, "sign-in.locked", "person", personId);
    return true;
  }
  return false;
}

/** An authenticator code or an unused recovery code. Recovery codes, once used, are emailed about (AUTH-7). */
async function useSecondFactor(tx: Tx, keys: KeyRing, personId: string, code: string): Promise<"totp" | "recovery" | null> {
  const [factor] = await tx.select().from(teamFactors).where(eq(teamFactors.personId, personId)).for("update");
  if (!factor?.enabledAt) return null;
  const key = await loadDataKey(tx, keys, personId);
  const step = matchTotp(decodeSecret(key, personId, factor.totpSecret), code, factor.lastUsedStep);
  if (step !== null) {
    await tx.update(teamFactors).set({ lastUsedStep: step }).where(eq(teamFactors.personId, personId));
    return "totp";
  }
  if (code.replace(/[^a-z0-9]/gi, "").length !== 16) return null;
  const [used] = await tx
    .update(recoveryCodes)
    .set({ usedAt: new Date() })
    .where(and(eq(recoveryCodes.personId, personId), eq(recoveryCodes.codeHash, hashRecoveryCode(code)), isNull(recoveryCodes.usedAt)))
    .returning({ id: recoveryCodes.id });
  if (!used) return null;
  const [left] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(recoveryCodes)
    .where(and(eq(recoveryCodes.personId, personId), isNull(recoveryCodes.usedAt)));
  await queueEmail(tx, keys, personId, "recovery-code-used", { remaining: left?.n ?? 0 });
  return "recovery";
}

async function replaceRecoveryCodes(tx: Tx, personId: string): Promise<string[]> {
  await tx.delete(recoveryCodes).where(eq(recoveryCodes.personId, personId));
  const codes = Array.from({ length: RECOVERY_CODE_COUNT }, newRecoveryCode);
  await tx.insert(recoveryCodes).values(codes.map((code) => ({ personId, codeHash: hashRecoveryCode(code) })));
  return codes;
}

/** Returns true when the device is new to this person. */
async function rememberDevice(tx: Tx, personId: string, deviceId: string): Promise<boolean> {
  const inserted = await tx
    .insert(knownDevices)
    .values({ personId, deviceHash: hashToken("device|" + deviceId) })
    .onConflictDoNothing()
    .returning({ personId: knownDevices.personId });
  return inserted.length > 0;
}

function encodeSecret(key: DataKey, personId: string, secret: Uint8Array, column = "totp_secret") {
  return encryptField(key, factorRef(personId, column), Buffer.from(secret).toString("base64url"));
}

function decodeSecret(key: DataKey, personId: string, stored: string, column = "totp_secret") {
  return new Uint8Array(Buffer.from(decryptField(key, factorRef(personId, column), stored), "base64url"));
}

// ---- a team member's own account (AUTH-7, AUTH-8) -------------------------

function teamCaller(caller: Caller) {
  if (caller.kind !== "person" || caller.role === "volunteer") throw new ForbiddenError();
  return caller;
}

async function announceSecurityChange(tx: Tx, keys: KeyRing, personId: string, change: "password" | "authenticator" | "recovery-codes") {
  await queueEmail(tx, keys, personId, "security-change", { change });
  await queueEmailToAdmins(tx, keys, "admin-security-change", { change }, personId);
  await appendAudit(tx, personId, `account.${change}`, "person", personId);
}

export async function changePassword(
  ctx: DataContext,
  input: { current: string; next: string; sessionToken: string },
): Promise<{ error: "wrong-password" } | { problem: PasswordProblem } | null> {
  const caller = teamCaller(ctx.caller);
  const { db, keys } = resolve(ctx);
  const [person] = await db.select().from(people).where(eq(people.id, caller.personId));
  if (!person || !(await verifyPassword(person.passwordHash, input.current))) return { error: "wrong-password" };
  const self = decryptPerson(await loadDataKey(db, keys, person.id), person);
  const problem = checkPassword(input.next, [self.email.split("@")[0]!, self.fullName]);
  if (problem) return { problem };
  const passwordHash = await hashPassword(input.next);
  await db.transaction(async (tx) => {
    await tx.update(people).set({ passwordHash }).where(eq(people.id, person.id));
    await endOtherSessions(tx, person.id, input.sessionToken);
    await announceSecurityChange(tx, keys, person.id, "password");
  });
  return null;
}

/** Starts replacing the authenticator app: a new secret, used only once its first code is confirmed. */
export async function beginAuthenticatorReset(ctx: DataContext): Promise<{ secret: Uint8Array; email: string }> {
  const caller = teamCaller(ctx.caller);
  const { db, keys } = resolve(ctx);
  const key = await loadDataKey(db, keys, caller.personId);
  const secret = newTotpSecret();
  await db
    .update(teamFactors)
    .set({ pendingSecret: encodeSecret(key, caller.personId, secret, "pending_secret") })
    .where(eq(teamFactors.personId, caller.personId));
  const [person] = await db.select({ email: people.email }).from(people).where(eq(people.id, caller.personId));
  return { secret, email: decryptField(key, personRef("email", caller.personId), person!.email) };
}

export async function pendingAuthenticator(ctx: DataContext): Promise<{ secret: Uint8Array; email: string } | null> {
  const caller = teamCaller(ctx.caller);
  const { db, keys } = resolve(ctx);
  const [row] = await db
    .select({ pending: teamFactors.pendingSecret, email: people.email })
    .from(teamFactors)
    .innerJoin(people, eq(people.id, teamFactors.personId))
    .where(eq(teamFactors.personId, caller.personId));
  if (!row?.pending) return null;
  const key = await loadDataKey(db, keys, caller.personId);
  return { secret: decodeSecret(key, caller.personId, row.pending, "pending_secret"), email: decryptField(key, personRef("email", caller.personId), row.email) };
}

export async function confirmAuthenticatorReset(ctx: DataContext, code: string): Promise<boolean> {
  const caller = teamCaller(ctx.caller);
  const { db, keys } = resolve(ctx);
  return db.transaction(async (tx) => {
    const [factor] = await tx.select().from(teamFactors).where(eq(teamFactors.personId, caller.personId)).for("update");
    if (!factor?.pendingSecret) return false;
    const key = await loadDataKey(tx, keys, caller.personId);
    const secret = decodeSecret(key, caller.personId, factor.pendingSecret, "pending_secret");
    const step = matchTotp(secret, code, null);
    if (step === null) return false;
    await tx
      .update(teamFactors)
      .set({ totpSecret: encodeSecret(key, caller.personId, secret), pendingSecret: null, lastUsedStep: step, enabledAt: new Date() })
      .where(eq(teamFactors.personId, caller.personId));
    await announceSecurityChange(tx, keys, caller.personId, "authenticator");
    return true;
  });
}

export async function regenerateRecoveryCodes(ctx: DataContext): Promise<string[]> {
  const caller = teamCaller(ctx.caller);
  const { db, keys } = resolve(ctx);
  return db.transaction(async (tx) => {
    const codes = await replaceRecoveryCodes(tx, caller.personId);
    await announceSecurityChange(tx, keys, caller.personId, "recovery-codes");
    return codes;
  });
}

export async function recoveryCodesLeft(ctx: DataContext): Promise<number> {
  const caller = teamCaller(ctx.caller);
  const { db } = resolve(ctx);
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(recoveryCodes)
    .where(and(eq(recoveryCodes.personId, caller.personId), isNull(recoveryCodes.usedAt)));
  return row?.n ?? 0;
}

export async function getOwnTeamAccount(ctx: DataContext) {
  const caller = teamCaller(ctx.caller);
  const { db, keys } = resolve(ctx);
  const [row] = await db.select().from(people).where(eq(people.id, caller.personId));
  if (!row) throw new ForbiddenError();
  const person = decryptPerson(await loadDataKey(db, keys, row.id), row);
  return { fullName: person.fullName, email: person.email, role: person.role };
}

// ---- managing the team (STF) ---------------------------------------------

export type TeamMember = {
  id: string;
  fullName: string;
  email: string;
  role: "admin" | "staff" | "viewer";
  status: "invited" | "active" | "suspended";
  lastActiveAt: Date | null;
};

/** Every team member, at most 100 (ACC-5): an organisation's team is small. */
export async function listTeam(ctx: DataContext): Promise<TeamMember[]> {
  requirePermission(ctx.caller, "team.manage");
  const { db, keys } = resolve(ctx);
  const rows = await db.select().from(people).where(and(eq(people.kind, "team"), ne(people.status, "pending"))).limit(100);
  const dataKeys = await loadDataKeys(db, keys, rows.map((r) => r.id));
  const members: TeamMember[] = [];
  for (const row of rows) {
    const key = dataKeys.get(row.id);
    if (!key) continue;
    members.push({
      id: row.id,
      fullName: decryptField(key, personRef("full_name", row.id), row.fullName),
      email: decryptField(key, personRef("email", row.id), row.email),
      role: row.role as TeamMember["role"],
      status: row.status as TeamMember["status"],
      lastActiveAt: row.lastActiveAt,
    });
  }
  await appendAudit(db, ctx.caller, "team.list", undefined, undefined, { records: members.length });
  return members.sort((a, b) => a.fullName.localeCompare(b.fullName));
}

export type TeamChange = { error: "last-admin" | "not-found" | "self" } | null;

/** STF-4: never removes or demotes the last admin. STF-5: making an admin emails every admin. */
export async function changeRole(ctx: DataContext, personId: string, role: "admin" | "staff" | "viewer"): Promise<TeamChange> {
  requirePermission(ctx.caller, "team.manage");
  const { db, keys } = resolve(ctx);
  return db.transaction(async (tx): Promise<TeamChange> => {
    const admins = await tx.select({ id: people.id }).from(people).where(and(eq(people.role, "admin"), eq(people.status, "active"))).for("update");
    const [target] = await tx.select().from(people).where(and(eq(people.id, personId), eq(people.kind, "team"))).for("update");
    if (!target) return { error: "not-found" };
    if (target.role === role) return null;
    if (target.role === "admin" && target.status === "active" && admins.length <= 1) return { error: "last-admin" };
    await tx.update(people).set({ role }).where(eq(people.id, personId));
    if (role === "admin") await queueEmailToAdmins(tx, keys, "admin-made-admin");
    await appendAudit(tx, ctx.caller, `team.role.${role}`, "person", personId);
    return null;
  });
}

export async function setTeamMemberSuspended(ctx: DataContext, personId: string, suspended: boolean): Promise<TeamChange> {
  requirePermission(ctx.caller, "team.manage");
  if (ctx.caller.kind === "person" && ctx.caller.personId === personId) return { error: "self" };
  const { db } = resolve(ctx);
  return db.transaction(async (tx): Promise<TeamChange> => {
    const admins = await tx.select({ id: people.id }).from(people).where(and(eq(people.role, "admin"), eq(people.status, "active"))).for("update");
    const [target] = await tx.select().from(people).where(and(eq(people.id, personId), eq(people.kind, "team"))).for("update");
    if (!target || target.status === "invited" || target.status === "pending") return { error: "not-found" };
    if (suspended && target.role === "admin" && target.status === "active" && admins.length <= 1) return { error: "last-admin" };
    await tx.update(people).set({ status: suspended ? "suspended" : "active" }).where(eq(people.id, personId));
    if (suspended) await endOtherSessions(tx, personId);
    await appendAudit(tx, ctx.caller, suspended ? "team.suspend" : "team.reactivate", "person", personId);
    return null;
  });
}

/** Withdraws an invitation that hasn't been accepted. */
export async function cancelInvitation(ctx: DataContext, personId: string): Promise<TeamChange> {
  requirePermission(ctx.caller, "team.manage");
  const { db } = resolve(ctx);
  const deleted = await db.delete(people).where(and(eq(people.id, personId), eq(people.status, "invited"))).returning({ id: people.id });
  if (!deleted.length) return { error: "not-found" };
  await appendAudit(db, ctx.caller, "team.cancel-invitation", "person", personId);
  return null;
}

/** SESS-6: an admin signs everyone else out. */
export async function signOutEveryone(ctx: DataContext, keepToken: string) {
  requirePermission(ctx.caller, "sessions.end-all");
  const { db } = resolve(ctx);
  await db.transaction(async (tx) => {
    await endEveryonesSessions(tx, keepToken);
    await appendAudit(tx, ctx.caller, "sessions.end-all");
  });
}

/** SESS-6: "sign out everywhere else", for anyone signed in. */
export async function signOutElsewhere(ctx: DataContext, keepToken: string) {
  if (ctx.caller.kind !== "person") throw new ForbiddenError();
  const { db } = resolve(ctx);
  await endOtherSessions(db, ctx.caller.personId, keepToken);
}
