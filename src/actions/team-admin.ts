"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { defineFormAction, UserError } from "@/access/define";
import { COOKIES, appOrigin, readCookie } from "@/access/cookies";
import { OPTIONAL_FIELDS } from "@/data/schema";
import { publishNotice, settingsInput, updateSettings } from "@/data/settings";
import { cancelInvitation, changeRole, inviteTeamMember, setTeamMemberSuspended, signOutEveryone, type TeamChange } from "@/data/team";

// Admins only. Inviting, role changes and settings are sensitive actions
// that need a fresh code (SESS-2).

const admin = ["admin"] as const;
const role = z.enum(["admin", "staff", "viewer"]);
const personId = z.uuid();

async function explain(change: TeamChange) {
  if (!change) {
    revalidatePath("/team/members");
    return { ok: true, data: { notice: (await getTranslations("Members"))("done") } };
  }
  const t = await getTranslations("Members");
  throw new UserError(change.error === "last-admin" ? t("lastAdmin") : change.error === "self" ? t("self") : t("notFound"));
}

export const invite = defineFormAction(
  {
    roles: admin,
    stepUp: true,
    input: z.object({
      fullName: z.string().trim().min(1, "Enter a name.").max(200),
      email: z.email({ error: "Enter an email address, such as name@example.org." }).max(254),
      role,
    }),
  },
  async (input, caller) => {
    const t = await getTranslations("Members");
    const result = await inviteTeamMember({ caller }, input, appOrigin());
    if ("error" in result) return { errors: { email: t("emailInUse") }, values: input };
    revalidatePath("/team/members");
    return { ok: true, data: { notice: t("invited") } };
  },
);

export const setRole = defineFormAction(
  { roles: admin, stepUp: true, input: z.object({ personId, role }) },
  async (input, caller) => explain(await changeRole({ caller }, input.personId, input.role)),
);

export const setSuspended = defineFormAction(
  { roles: admin, stepUp: true, input: z.object({ personId, suspended: z.enum(["true", "false"]) }) },
  async (input, caller) => explain(await setTeamMemberSuspended({ caller }, input.personId, input.suspended === "true")),
);

export const withdrawInvitation = defineFormAction({ roles: admin, input: z.object({ personId }) }, async (input, caller) =>
  explain(await cancelInvitation({ caller }, input.personId)),
);

export const endEveryonesSessions = defineFormAction({ roles: admin, stepUp: true, input: z.object({}) }, async (_input, caller) => {
  const token = await readCookie(COOKIES.session);
  if (token) await signOutEveryone({ caller }, token);
  return { ok: true, data: { notice: (await getTranslations("Members"))("signedOutEveryone") } };
});

const settingsForm = z.looseObject({
  organisationName: z.string().max(120).default(""),
  timeZone: z.string().max(64),
  portalTitle: z.string().max(200).default(""),
  portalDescription: z.string().max(400).default(""),
  guardianConsentAge: z.string(),
  sessionIdleMinutes: z.string(),
  sessionMaxHours: z.string(),
  cancellationCutoffHours: z.string(),
  reminderHours: z.string(),
  retentionMonths: z.string(),
  auditRetentionMonths: z.string(),
  skillTags: z.string().max(2000).default(""),
});

export const saveSettings = defineFormAction({ roles: admin, stepUp: true, input: settingsForm }, async (input, caller) => {
  const values = {
    organisationName: input.organisationName,
    timeZone: input.timeZone,
    portalTitle: input.portalTitle,
    portalDescription: input.portalDescription,
    guardianConsentAge: input.guardianConsentAge,
    sessionIdleMinutes: input.sessionIdleMinutes,
    sessionMaxHours: input.sessionMaxHours,
    cancellationCutoffHours: input.cancellationCutoffHours,
    reminderHours: input.reminderHours,
    retentionMonths: input.retentionMonths,
    auditRetentionMonths: input.auditRetentionMonths,
    profileFields: Object.fromEntries(OPTIONAL_FIELDS.map((f) => [f, input[`field_${f}`]])),
    skillTags: input.skillTags.split(",").map((s) => s.trim()).filter(Boolean),
  };
  const parsed = settingsInput.safeParse(values);
  if (!parsed.success) {
    const errors: Record<string, string> = {};
    for (const issue of parsed.error.issues) errors[String(issue.path[0])] ??= issue.message;
    return { errors, values: input as Record<string, string> };
  }
  await updateSettings({ caller }, parsed.data);
  revalidatePath("/team/settings");
  return { ok: true, data: { notice: (await getTranslations("Settings"))("saved") } };
});

export const publishPrivacyNotice = defineFormAction(
  {
    roles: admin,
    stepUp: true,
    input: z.object({ text: z.string().trim().min(50, "Write at least 50 characters.").max(50_000) }),
  },
  async (input, caller) => {
    const version = await publishNotice({ caller }, input.text);
    revalidatePath("/team/settings");
    return { ok: true, data: { notice: (await getTranslations("Settings"))("noticePublished", { version }) } };
  },
);
