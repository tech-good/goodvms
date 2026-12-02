"use server";

import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { defineFormAction, definePublicFormAction, UserError } from "@/access/define";
import { COOKIES, appOrigin, clearCookie, readCookie, requestMeta, setCookie } from "@/access/cookies";
import { allow, RULES } from "@/auth/rate-limit";
import { passedDisplay } from "@/access/checkin-pass";
import { checkInCarried } from "@/data/checkin";
import { hashToken } from "@/crypto/tokens";
import { roleSummary, signUpForRole } from "@/data/events";
import { daysInput } from "@/data/members";
import { joinProgramme, leaveProgramme, programmeSummary, setMyDays } from "@/data/programmes-portal";
import { findSession, signOutSession } from "@/data/sessions";
import { signOutElsewhere as endOtherSessions } from "@/data/team";
import { VOLUNTEER_SESSION_DAYS } from "@/data/maintenance";
import { getSettings } from "@/data/settings";
import { agreeToNotice, redeemLink, requestSignInLink, signUpVolunteer, updateOwnProfile } from "@/data/volunteers";

// Volunteers: sign-up (VOL-1 to VOL-3, VOL-9), emailed links (VOL-6), their
// own profile (VOL-7) and notice reviews (PRV-1).

const email = z.email({ error: "Enter an email address, such as name@example.org." }).max(254);

async function limitEmail(address: string) {
  const { ip } = await requestMeta();
  const t = await getTranslations("Errors");
  if (!allow(`email:${hashToken(address.trim().toLowerCase())}`, RULES.emailByAddress) || !allow(`signup:${ip}`, RULES.signUpByIp)) {
    throw new UserError(t("tooMany"));
  }
}

export const signUp = definePublicFormAction(
  {
    input: z.looseObject({
      // Checked with the rest of the form by the data layer, so every problem shows at once.
      email: z.string().max(254),
      noticeVersion: z.coerce.number().int(),
      consent: z.string().optional(),
      olderThan: z.string().optional(),
      role: z.string().optional(),
      programme: z.string().optional(),
    }),
  },
  async (input) => {
    await limitEmail(input.email);
    const t = await getTranslations("SignUp");
    const { email: address, noticeVersion, olderThan, role, programme, ...rest } = input;
    const profile: Record<string, unknown> = { ...rest };
    delete profile.consent;
    const outcome = await signUpVolunteer(
      { origin: appOrigin() },
      { email: address, profile, noticeVersion, olderThanConsentAge: olderThan === "on", consented: input.consent === "on", intentRoleId: role || undefined, intentProgrammeId: programme || undefined },
    );
    if (outcome === "sent") redirect("/check-email");
    if (typeof outcome === "object") return { errors: outcome.invalid, values: { ...profile, email: address } as Record<string, string> };
    if (outcome === "under-age") {
      const { guardianConsentAge } = await getSettings({ caller: { kind: "system", job: "sign-up" } });
      return { message: t("underAge", { age: guardianConsentAge }) };
    }
    if (outcome === "notice-changed") return { message: t("noticeChanged"), values: { ...profile, email: address } as Record<string, string> };
    return { message: t("closed") };
  },
);

export const requestLink = definePublicFormAction(
  {
    input: z.object({
      email,
      role: z.uuid().optional().or(z.literal("")),
      programme: z.uuid().optional().or(z.literal("")),
      checkin: z.uuid().optional().or(z.literal("")),
    }),
  },
  async ({ email: address, role, programme, checkin }) => {
  await limitEmail(address);
  // CHK-4: a check-in goes with the link only for the display this visitor scanned a current code of.
  const checkinId = checkin && checkin === (await passedDisplay()) ? checkin : undefined;
  await requestSignInLink({ origin: appOrigin() }, address, { roleId: role || undefined, programmeId: programme || undefined, checkinId });
  redirect("/check-email");
  },
);

export const continueWithLink = definePublicFormAction({ input: z.object({ token: z.string().min(20).max(100) }) }, async ({ token }) => {
  const redeemed = await redeemLink({}, token, await requestMeta());
  if (!redeemed) throw new UserError((await getTranslations("Link"))("expired"));
  await setCookie(COOKIES.session, redeemed.session, VOLUNTEER_SESSION_DAYS * 86_400);
  // CHK-4: finish the check-in they started before signing in.
  if (redeemed.intentCheckinId) {
    const session = await findSession(redeemed.session, { touch: false });
    if (session) {
      const caller = { kind: "person" as const, personId: session.personId, role: session.role, steppedUpAt: session.steppedUpAt };
      const outcome = await checkInCarried({ caller }, redeemed.intentCheckinId);
      redirect(`/check-in/result/${redeemed.intentCheckinId}?r=${outcome}`);
    }
  }
  // PUB-4: finish the sign-up, or the joining, they started before signing in.
  if (redeemed.intentRoleId || redeemed.intentProgrammeId) {
    const session = await findSession(redeemed.session, { touch: false });
    if (session) {
      const caller = { kind: "person" as const, personId: session.personId, role: session.role, steppedUpAt: session.steppedUpAt };
      if (redeemed.intentRoleId) {
        const { outcome, path } = await signUpForRole({ caller }, redeemed.intentRoleId, appOrigin());
        if (path) redirect(`${path}?signup=${outcome}`);
      } else if (redeemed.intentProgrammeId) {
        const { outcome, path } = await joinProgramme({ caller }, redeemed.intentProgrammeId, [], appOrigin());
        if (path) redirect(`${path}?join=${outcome}`);
      }
    }
  }
  redirect("/me");
});

/** PUB-3, PUB-4, SGN-1: "Sign up" on an event's page. Visitors sign in or create an account first. */
export const takeRole = definePublicFormAction({ input: z.object({ roleId: z.uuid() }) }, async ({ roleId }, caller) => {
  if (caller.kind !== "person") redirect(`/sign-in?role=${roleId}`);
  if (caller.role !== "volunteer") {
    const summary = await roleSummary({ caller }, roleId);
    redirect(`${summary?.path ?? "/events"}?signup=team`);
  }
  const { outcome, path } = await signUpForRole({ caller }, roleId, appOrigin());
  redirect(`${path ?? "/events"}?signup=${outcome}`);
});

/**
 * PUB-3, PUB-4, SGN-6, PRG-7: "Join" on a programme's page, for every
 * session or the days chosen. Visitors sign in or create an account first,
 * and join for every session; they can choose days afterwards.
 */
export const joinProgrammeAction = definePublicFormAction({ input: z.object({ programmeId: z.uuid(), days: daysInput }) }, async ({ programmeId, days }, caller) => {
  if (caller.kind !== "person") redirect(`/sign-in?programme=${programmeId}`);
  if (caller.role !== "volunteer") {
    const summary = await programmeSummary({ caller }, programmeId);
    redirect(`${summary?.path ?? "/programmes"}?join=team`);
  }
  const { outcome, path } = await joinProgramme({ caller }, programmeId, days, appOrigin());
  redirect(`${path ?? "/programmes"}?join=${outcome}`);
});

/** SGN-6: a member leaves. The page's join form takes the leave form's place, so the outcome goes in the address. */
export const leaveProgrammeAction = defineFormAction({ roles: ["volunteer"], input: z.object({ programmeId: z.uuid() }) }, async ({ programmeId }, caller) => {
  const { path } = await leaveProgramme({ caller }, programmeId, appOrigin());
  redirect(`${path ?? "/programmes"}?join=has-left`);
});

/** PRG-7: a member changes their days. */
export const saveMyDays = defineFormAction({ roles: ["volunteer"], input: z.object({ programmeId: z.uuid(), days: daysInput }) }, async ({ programmeId, days }, caller) => {
  const t = await getTranslations("PortalProgrammes");
  const outcome = await setMyDays({ caller }, programmeId, days);
  if (outcome === "no-days") return { errors: { days: t("chooseADay") } };
  if (outcome === "not-member") throw new UserError(t("notMember"));
  return { ok: true, data: { notice: t("daysSaved") } };
});

export const saveProfile = defineFormAction({ roles: ["volunteer"], input: z.looseObject({}) }, async (input, caller) => {
  const result = await updateOwnProfile({ caller }, input);
  if (result) return { errors: result.invalid, values: input as Record<string, string> };
  return { ok: true, data: { notice: (await getTranslations("Me"))("saved") } };
});

export const agreeToNewNotice = defineFormAction(
  { roles: ["volunteer"], input: z.object({ version: z.coerce.number().int() }) },
  async ({ version }, caller) => {
    await agreeToNotice({ caller }, version);
    redirect("/me");
  },
);

export const signOut = definePublicFormAction({ input: z.object({}) }, async () => {
  const token = await readCookie(COOKIES.session);
  if (token) await signOutSession(token);
  await clearCookie(COOKIES.session);
  redirect("/");
});

export const signOutOtherDevices = defineFormAction(
  { roles: ["volunteer", "admin", "staff", "viewer"], input: z.object({}) },
  async (_input, caller) => {
    const token = await readCookie(COOKIES.session);
    if (token) await endOtherSessions({ caller }, token);
    return { ok: true, data: { notice: (await getTranslations("Me"))("signedOutElsewhere") } };
  },
);
