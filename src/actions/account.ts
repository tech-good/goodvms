"use server";

import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { defineFormAction, UserError, type FormState } from "@/access/define";
import { COOKIES, readCookie } from "@/access/cookies";
import { beginAuthenticatorReset, changePassword, confirmAuthenticatorReset, regenerateRecoveryCodes } from "@/data/team";

// A team member's own security settings (AUTH-7, AUTH-8). Each needs a
// fresh code first (SESS-2).

const team = ["admin", "staff", "viewer"] as const;

export const updatePassword = defineFormAction(
  {
    roles: team,
    stepUp: true,
    input: z.object({ currentPassword: z.string().min(1, "Enter your current password.").max(1024), newPassword: z.string().max(1024) }),
  },
  async (input, caller): Promise<FormState> => {
    const token = await readCookie(COOKIES.session);
    if (!token) throw new UserError((await getTranslations("Errors"))("attemptExpired"));
    const result = await changePassword({ caller }, { current: input.currentPassword, next: input.newPassword, sessionToken: token });
    if (result && "error" in result) return { errors: { currentPassword: (await getTranslations("Account"))("wrongPassword") } };
    if (result) return { errors: { newPassword: (await getTranslations("Errors"))(`password.${result.problem}`) } };
    return { ok: true, data: { notice: (await getTranslations("Account"))("passwordChanged") } };
  },
);

export const startAuthenticatorReset = defineFormAction({ roles: team, stepUp: true, input: z.object({}) }, async (_input, caller) => {
  await beginAuthenticatorReset({ caller });
  redirect("/team/account/authenticator");
});

export const finishAuthenticatorReset = defineFormAction(
  { roles: team, stepUp: true, input: z.object({ code: z.string().trim().min(6, "Enter the code.").max(12) }) },
  async (input, caller) => {
    if (!(await confirmAuthenticatorReset({ caller }, input.code))) return { errors: { code: (await getTranslations("Errors"))("wrongCode") } };
    return { ok: true };
  },
);

export const makeRecoveryCodes = defineFormAction({ roles: team, stepUp: true, input: z.object({}) }, async (_input, caller) => {
  return { ok: true, data: { recoveryCodes: await regenerateRecoveryCodes({ caller }) } };
});
