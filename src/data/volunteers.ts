import { and, desc, eq, gt, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { ForbiddenError } from "@/access/roles";
import { emailIndex } from "@/crypto/blind-index";
import type { KeyRing } from "@/crypto/keys";
import { hashToken, newToken } from "@/crypto/tokens";
import { appendAudit } from "./audit";
import { resolve, resolveDb, type DataContext } from "./context";
import type { Database, Tx } from "./db";
import { loadDataKey } from "./keys";
import { PENDING_SIGN_UP_HOURS } from "./maintenance";
import { queueEmail } from "./outbox";
import { decryptPerson, encryptProfile, insertPerson, type Person } from "./people";
import { ageOn, profileSchema, type ProfileValues } from "./profile";
import { authTokens, consents, noticeVersions, people, settings } from "./schema";
import { issueSession, type RequestMeta } from "./sessions";
import { currentNotice, getSettings } from "./settings";

// Volunteers' accounts (VOL): sign-up with consent (VOL-1, VOL-2), email
// confirmation (VOL-3), sign-in by emailed link (VOL-6), their own profile
// (VOL-7), and reviewing a new privacy notice (PRV-1).
//
// Sign-up and sign-in are public flows: they act for the installation, and
// each does only its one narrow thing. They never say whether an address
// already has an account; the email does.

export const SIGN_IN_LINK_MINUTES = 15; // VOL-6 (assumed)

type Ctx = { db?: Database; keys?: KeyRing; origin: string };
const system = { kind: "system", job: "volunteer-accounts" } as const;
const minutes = (n: number) => new Date(Date.now() + n * 60_000);

/** PUB-4: what a visitor started before signing in: an event role, or a programme to join. */
export type Intent = { roleId?: string; programmeId?: string; checkinId?: string };

const uuidOrNull = (v?: string) => (v && z.uuid().safeParse(v).success ? v : null);

async function issueLink(tx: Tx, personId: string, purpose: "confirm-email" | "sign-in", origin: string, intent: Intent = {}) {
  // A new link cancels the person's earlier unused ones.
  await tx.delete(authTokens).where(and(eq(authTokens.personId, personId), inArray(authTokens.purpose, ["confirm-email", "sign-in"]), isNull(authTokens.usedAt)));
  const token = newToken();
  await tx.insert(authTokens).values({
    tokenHash: hashToken(token),
    purpose,
    personId,
    // PUB-4: the sign-up a visitor started travels with the link, so it
    // completes even when the email is opened on another device.
    intentRoleId: uuidOrNull(intent.roleId),
    intentProgrammeId: uuidOrNull(intent.programmeId),
    // CHK-4: a check-in started while signed out, with a pass (plan 5.6).
    intentCheckinId: uuidOrNull(intent.checkinId),
    expiresAt: minutes(purpose === "confirm-email" ? PENDING_SIGN_UP_HOURS * 60 : SIGN_IN_LINK_MINUTES),
  });
  return `${origin}/link/${token}`;
}

export type SignUpOutcome = "sent" | "under-age" | "closed" | "notice-changed";

/**
 * VOL-1, VOL-2, VOL-3, VOL-9. Nothing is stored for someone under the
 * guardian-consent age: the guardian flow comes after the MVP.
 */
export async function signUpVolunteer(
  ctx: Ctx,
  input: {
    email: string;
    profile: Record<string, unknown>;
    noticeVersion: number;
    olderThanConsentAge: boolean;
    consented?: boolean;
    /** PUB-4: the event role they started signing up for. */
    intentRoleId?: string;
    intentProgrammeId?: string;
  },
): Promise<SignUpOutcome | { invalid: Record<string, string> }> {
  const { db, keys } = resolve({ ...ctx, caller: system });
  const config = await getSettings({ caller: system, db });
  const notice = await currentNotice({ caller: system, db });
  if (!notice) return "closed";
  if (input.noticeVersion !== notice.version) return "notice-changed";

  // Every problem at once: the profile's, and agreement to the notice.
  const parsed = profileSchema(config.profileFields, config.skillTags).safeParse(input.profile);
  const problems: Record<string, string> = {
    ...(z.email().max(254).safeParse(input.email.trim()).success ? {} : { email: "Enter an email address, such as name@example.org." }),
    ...(parsed.success ? {} : fieldErrors(parsed.error)),
    ...(input.consented === false ? { consent: "Agree to the privacy notice to sign up." } : {}),
  };
  if (!parsed.success || Object.keys(problems).length) return { invalid: problems };
  const profile = parsed.data;

  const age = profile.dateOfBirth ? ageOn(profile.dateOfBirth) : null;
  if (age !== null ? age < config.guardianConsentAge : !input.olderThanConsentAge) return "under-age";

  await db.transaction(async (tx) => {
    const [existing] = await tx.select().from(people).where(eq(people.emailIndex, emailIndex(keys, input.email)));
    if (existing?.status === "pending") {
      await queueEmail(tx, keys, existing.id, "confirm-email", { link: await issueLink(tx, existing.id, "confirm-email", ctx.origin, { roleId: input.intentRoleId, programmeId: input.intentProgrammeId }) });
      return;
    }
    if (existing?.status === "active") {
      const link = existing.kind === "volunteer" ? await issueLink(tx, existing.id, "sign-in", ctx.origin, { roleId: input.intentRoleId, programmeId: input.intentProgrammeId }) : `${ctx.origin}/team/sign-in`;
      await queueEmail(tx, keys, existing.id, "already-registered", { link });
      return;
    }
    if (existing) return;

    const { id } = await insertPerson(tx, keys, { kind: "volunteer", role: "volunteer", status: "pending", email: input.email, fullName: profile.fullName }, profile);
    await tx.insert(consents).values({ personId: id, noticeVersion: notice.version, method: "sign-up" });
    await queueEmail(tx, keys, id, "confirm-email", { link: await issueLink(tx, id, "confirm-email", ctx.origin, { roleId: input.intentRoleId, programmeId: input.intentProgrammeId }) });
    await appendAudit(tx, id, "volunteer.sign-up", "person", id);
  });
  return "sent";
}

/** VOL-6: emails a sign-in link to an active volunteer, or a new confirmation link to a pending one. */
export async function requestSignInLink(ctx: Ctx, email: string, intent: Intent = {}): Promise<void> {
  const { db, keys } = resolve({ ...ctx, caller: system });
  await db.transaction(async (tx) => {
    const [person] = await tx.select().from(people).where(eq(people.emailIndex, emailIndex(keys, email)));
    if (!person || person.kind !== "volunteer") return;
    if (person.status === "active") {
      await queueEmail(tx, keys, person.id, "sign-in-link", { link: await issueLink(tx, person.id, "sign-in", ctx.origin, intent) });
    } else if (person.status === "pending") {
      await queueEmail(tx, keys, person.id, "confirm-email", { link: await issueLink(tx, person.id, "confirm-email", ctx.origin, intent) });
    }
  });
}

/** Whether a link is still usable, without using it: emailed links are opened by scanners too. */
export async function linkIsValid(ctx: Omit<Ctx, "origin">, token: string): Promise<boolean> {
  const { db } = resolve({ ...ctx, caller: system });
  const [row] = await db
    .select({ hash: authTokens.tokenHash })
    .from(authTokens)
    .where(
      and(
        eq(authTokens.tokenHash, hashToken(token)),
        inArray(authTokens.purpose, ["confirm-email", "sign-in"]),
        isNull(authTokens.usedAt),
        gt(authTokens.expiresAt, new Date()),
      ),
    );
  return Boolean(row);
}

/**
 * Uses a confirmation or sign-in link once, and signs the volunteer in.
 * Returns the session token, and the event role they started signing up
 * for or the programme they started joining, if any (PUB-4).
 */
export async function redeemLink(
  ctx: Omit<Ctx, "origin">,
  token: string,
  meta: RequestMeta,
): Promise<{ session: string; intentRoleId: string | null; intentProgrammeId: string | null; intentCheckinId: string | null } | null> {
  const { db, keys } = resolve({ ...ctx, caller: system });
  return db.transaction(async (tx) => {
    const [used] = await tx
      .update(authTokens)
      .set({ usedAt: new Date() })
      .where(
        and(
          eq(authTokens.tokenHash, hashToken(token)),
          inArray(authTokens.purpose, ["confirm-email", "sign-in"]),
          isNull(authTokens.usedAt),
          gt(authTokens.expiresAt, new Date()),
        ),
      )
      .returning();
    if (!used?.personId) return null;
    const [person] = await tx.select().from(people).where(eq(people.id, used.personId));
    if (!person || person.kind !== "volunteer") return null;

    if (used.purpose === "confirm-email" && person.status === "pending") {
      await tx.update(people).set({ status: "active", confirmedAt: new Date() }).where(eq(people.id, person.id));
    } else if (person.status !== "active") {
      return null;
    }
    await appendAudit(tx, person.id, used.purpose === "confirm-email" ? "volunteer.confirm" : "sign-in.link", "person", person.id);
    return { session: await issueSession(tx, keys, person.id, meta), intentRoleId: used.intentRoleId, intentProgrammeId: used.intentProgrammeId, intentCheckinId: used.intentCheckinId };
  });
}

function requireVolunteer(ctx: DataContext) {
  if (ctx.caller.kind !== "person" || ctx.caller.role !== "volunteer") throw new ForbiddenError();
  return ctx.caller.personId;
}

/** VOL-7, VOL-8: a volunteer sees only their own record. */
export async function getOwnProfile(ctx: DataContext): Promise<Person> {
  const personId = requireVolunteer(ctx);
  const { db, keys } = resolve(ctx);
  const [row] = await db.select().from(people).where(eq(people.id, personId));
  if (!row) throw new ForbiddenError();
  return decryptPerson(await loadDataKey(db, keys, personId), row);
}

/** VOL-7, PRV-5. Email changes, which need the new address confirmed, come later. */
export async function updateOwnProfile(ctx: DataContext, raw: Record<string, unknown>): Promise<{ invalid: Record<string, string> } | null> {
  const personId = requireVolunteer(ctx);
  const { db, keys } = resolve(ctx);
  const config = await getSettings({ caller: ctx.caller, db });
  const parsed = profileSchema(config.profileFields, config.skillTags).safeParse(raw);
  if (!parsed.success) return { invalid: fieldErrors(parsed.error) };
  const values: ProfileValues = parsed.data;
  await db.transaction(async (tx) => {
    const key = await loadDataKey(tx, keys, personId);
    await tx.update(people).set(encryptProfile(key, personId, values)).where(eq(people.id, personId));
    await appendAudit(tx, personId, "profile.update", "person", personId);
  });
  return null;
}

/** PRV-1: the notice a volunteer must review before going on, if a newer one was published. */
export async function noticeToReview(ctx: DataContext) {
  const personId = requireVolunteer(ctx);
  const db = resolveDb(ctx);
  const notice = await currentNotice({ caller: ctx.caller, db });
  if (!notice) return null;
  const [latest] = await db
    .select({ version: consents.noticeVersion })
    .from(consents)
    .where(eq(consents.personId, personId))
    .orderBy(desc(consents.noticeVersion))
    .limit(1);
  return latest && latest.version >= notice.version ? null : notice;
}

/** PRV-1, PRV-2: records agreement to the current notice. */
export async function agreeToNotice(ctx: DataContext, version: number): Promise<boolean> {
  const personId = requireVolunteer(ctx);
  const db = resolveDb(ctx);
  return db.transaction(async (tx) => {
    const [current] = await tx.select({ version: noticeVersions.version }).from(noticeVersions).orderBy(desc(noticeVersions.version)).limit(1);
    if (!current || current.version !== version) return false;
    await tx.insert(consents).values({ personId, noticeVersion: version, method: "review" });
    await appendAudit(tx, personId, "notice.agree", "notice", String(version));
    return true;
  });
}

/** For the sign-up form: which fields to show, and the notice to agree to. */
export async function signUpForm(ctx: Omit<Ctx, "origin">) {
  const db = resolveDb(ctx);
  const [config] = await db
    .select({ fields: settings.profileFields, skillTags: settings.skillTags, age: settings.guardianConsentAge, organisation: settings.organisationName })
    .from(settings)
    .where(eq(settings.id, 1));
  return { ...config!, notice: await currentNotice({ caller: system, db }) };
}

export function fieldErrors(error: { issues: { path: PropertyKey[]; message: string }[] }): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? "form");
    out[key] ??= issue.message;
  }
  return out;
}

