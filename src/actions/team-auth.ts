"use server";

import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { defineAction, defineFormAction, definePublicFormAction, UserError } from "@/access/define";
import { COOKIES, clearCookie, readCookie, requestMeta, setCookie } from "@/access/cookies";
import { describeDevice } from "@/auth/device";
import { allow, RULES } from "@/auth/rate-limit";
import { hashToken, newToken } from "@/crypto/tokens";
import { findSession, keepSessionAlive as touch } from "@/data/sessions";
import {
  acceptInvitation,
  completeEnrolment,
  finishTeamSignIn,
  setUpFirstAdmin,
  startTeamSignIn,
  stepUp,
  CODE_ATTEMPT_MINUTES,
  ENROL_ATTEMPT_MINUTES,
} from "@/data/team";
import type { PasswordProblem } from "@/auth/password";

// Team sign-in (AUTH-1, AUTH-6), the first admin, invitations (STF-2),
// authenticator set-up (AUTH-3, AUTH-7), step-up (SESS-2) and keeping a
// session alive (SESS-4).

const email = z.email({ error: "Enter an email address, such as name@example.org." }).max(254);
const password = z.string().min(1, "Enter your password.").max(1024);
const code = z.string().trim().min(6, "Enter the code.").max(40);

async function errors() {
  return getTranslations("Errors");
}

async function passwordError(problem: PasswordProblem) {
  return { errors: { password: (await errors())(`password.${problem}`) } };
}

async function limit(key: string, rule: (typeof RULES)[keyof typeof RULES]) {
  if (!allow(key, rule)) throw new UserError((await errors())("tooMany"));
}

/** The device cookie that tells known devices from new ones (AUTH-9). */
async function device() {
  let id = await readCookie(COOKIES.device);
  if (!id) {
    id = newToken(16);
    await setCookie(COOKIES.device, id, 400 * 86_400);
  }
  return { deviceId: id, description: describeDevice((await requestMeta()).userAgent) };
}

export const createFirstAdmin = definePublicFormAction(
  {
    input: z.object({
      token: z.string().min(20).max(100),
      fullName: z.string().trim().min(1, "Enter your full name.").max(200),
      email,
      password,
    }),
  },
  async (input) => {
    await limit(`setup:${(await requestMeta()).ip}`, RULES.signInByIp);
    const result = await setUpFirstAdmin({}, input);
    if ("problem" in result) return passwordError(result.problem);
    if ("error" in result) {
      if (result.error === "email-in-use") return { errors: { email: (await errors())("emailInUse") } };
      throw new UserError((await getTranslations("SetUp"))("invalid"));
    }
    await setCookie(COOKIES.attempt, result.attempt, ENROL_ATTEMPT_MINUTES * 60);
    redirect("/team/enrol");
  },
);

export const acceptTeamInvitation = definePublicFormAction(
  { input: z.object({ token: z.string().min(20).max(100), password }) },
  async (input) => {
    await limit(`invite:${(await requestMeta()).ip}`, RULES.signInByIp);
    const result = await acceptInvitation({}, input);
    if ("problem" in result) return passwordError(result.problem);
    if ("error" in result) throw new UserError((await getTranslations("Invitation"))("invalid"));
    await setCookie(COOKIES.attempt, result.attempt, ENROL_ATTEMPT_MINUTES * 60);
    redirect("/team/enrol");
  },
);

export const confirmEnrolment = definePublicFormAction({ input: z.object({ code }) }, async (input) => {
  const attempt = await readCookie(COOKIES.attempt);
  const t = await errors();
  if (!attempt) throw new UserError((await getTranslations("Enrol"))("expired"));
  await limit(`code:${(await requestMeta()).ip}`, RULES.codeByIp);
  const result = await completeEnrolment({}, attempt, input.code, await requestMeta(), await device());
  if ("error" in result) {
    if (result.error === "wrong-code") return { errors: { code: t("wrongCode") } };
    await clearCookie(COOKIES.attempt);
    throw new UserError((await getTranslations("Enrol"))("expired"));
  }
  await clearCookie(COOKIES.attempt);
  await setCookie(COOKIES.session, result.session);
  return { ok: true, data: { recoveryCodes: result.recoveryCodes } };
});

export const teamSignIn = definePublicFormAction({ input: z.object({ email, password }) }, async (input) => {
  const { ip } = await requestMeta();
  await limit(`signin:${ip}`, RULES.signInByIp);
  await limit(`signin:${hashToken(input.email.trim().toLowerCase())}`, RULES.signInByAccount);
  const t = await errors();
  const result = await startTeamSignIn({}, input.email, input.password);
  if ("error" in result) {
    // Slow repeated failures down (AUTH-6).
    await new Promise((r) => setTimeout(r, 400));
    throw new UserError(result.error === "locked" ? t("locked") : t("wrongSignIn"));
  }
  await setCookie(COOKIES.attempt, result.attempt, CODE_ATTEMPT_MINUTES * 60);
  redirect("/team/sign-in/code");
});

export const teamSignInCode = definePublicFormAction({ input: z.object({ code }) }, async (input) => {
  const attempt = await readCookie(COOKIES.attempt);
  const t = await errors();
  if (!attempt) throw new UserError(t("attemptExpired"));
  await limit(`code:${(await requestMeta()).ip}`, RULES.codeByIp);
  const result = await finishTeamSignIn({}, attempt, input.code, await requestMeta(), await device());
  if ("error" in result) {
    await new Promise((r) => setTimeout(r, 400));
    if (result.error === "wrong-code") return { errors: { code: t("wrongCode") } };
    await clearCookie(COOKIES.attempt);
    throw new UserError(result.error === "locked" ? t("locked") : t("attemptExpired"));
  }
  await clearCookie(COOKIES.attempt);
  await setCookie(COOKIES.session, result.session);
  redirect("/team");
});

/** Only paths inside the team pages; never another site. */
function safeNext(next: string | undefined) {
  return next && /^\/team(\/[\w\-/]*)?$/.test(next) ? next : "/team";
}

export const confirmStepUp = defineFormAction(
  { roles: ["admin", "staff", "viewer"], input: z.object({ code, next: z.string().max(200).optional() }) },
  async (input, caller) => {
    const token = await readCookie(COOKIES.session);
    const t = await errors();
    if (!token) throw new UserError(t("attemptExpired"));
    await limit(`code:${(await requestMeta()).ip}`, RULES.codeByIp);
    const result = await stepUp({ caller }, token, input.code);
    if ("error" in result) {
      if (result.error === "locked") throw new UserError(t("locked"));
      return { errors: { code: t("wrongCode") } };
    }
    await setCookie(COOKIES.session, result.session);
    redirect(safeNext(input.next));
  },
);

/** SESS-4: "Keep working". Returns the milliseconds left before an idle sign-out. */
export const keepSessionAlive = defineAction({ roles: ["admin", "staff", "viewer"], input: z.object({}) }, async () => {
  const token = await readCookie(COOKIES.session);
  if (!token) return null;
  await touch(token);
  const expires = (await findSession(token, { touch: false }))?.idleExpiresAt;
  return expires ? expires.getTime() - Date.now() : null;
});
