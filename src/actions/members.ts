"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { defineFormAction, UserError, type FormState } from "@/access/define";
import { appOrigin } from "@/access/cookies";
import { addMember, adjustSessionHours, daysInput, markSession, removeMember, setMemberDays } from "@/data/members";

// Staff manage a programme's members (SGN-7, PRG-7) and attendance at its
// sessions (HRS-1, HRS-2).

const managers = ["admin", "staff"] as const;
const id = z.uuid();

async function done(path: string, ns: string, key: string): Promise<FormState> {
  revalidatePath(path);
  return { ok: true, data: { notice: (await getTranslations(ns))(key) } };
}

export const addMemberAction = defineFormAction(
  { roles: managers, input: z.object({ programmeId: id, email: z.email({ error: "Enter an email address, such as name@example.org." }), days: daysInput }) },
  async (input, caller): Promise<FormState> => {
    const outcome = await addMember({ caller }, input.programmeId, input.email, input.days, appOrigin());
    const t = await getTranslations("ProgrammeMembers");
    if (outcome !== "joined") return { errors: { [outcome === "no-days" ? "days" : "email"]: t(`outcomes.${outcome}`) }, values: { email: input.email, days: input.days } };
    return done(`/team/programmes/${input.programmeId}/members`, "ProgrammeMembers", "outcomes.joined");
  },
);

export const removeMemberAction = defineFormAction({ roles: managers, input: z.object({ programmeId: id, memberId: id }) }, async (input, caller) => {
  await removeMember({ caller }, input.memberId, appOrigin());
  return done(`/team/programmes/${input.programmeId}/members`, "ProgrammeMembers", "removed");
});

export const saveMemberDays = defineFormAction({ roles: managers, input: z.object({ programmeId: id, memberId: id, days: daysInput }) }, async (input, caller): Promise<FormState> => {
  // None ticked means every session, like all of them.
  const outcome = await setMemberDays({ caller }, input.memberId, input.days.length ? input.days : ["MO", "TU", "WE", "TH", "FR", "SA", "SU"]);
  if (outcome === "not-found") throw new UserError((await getTranslations("ProgrammeMembers"))("outcomes.not-found"));
  return done(`/team/programmes/${input.programmeId}/members`, "ProgrammeMembers", "daysSaved");
});

export const markSessionAction = defineFormAction(
  { roles: managers, input: z.object({ programmeId: id, sessionId: id, personId: id, status: z.enum(["attended", "absent", "unmarked"]) }) },
  async (input, caller) => {
    const t = await getTranslations("SessionSheet");
    const outcome = await markSession({ caller }, input.sessionId, input.personId, input.status);
    if (outcome === "not-started") throw new UserError(t("notStarted"));
    if (outcome === "cancelled") throw new UserError(t("skipped"));
    return done(`/team/programmes/${input.programmeId}/sessions/${input.sessionId}`, "SessionSheet", "marked");
  },
);

export const adjustSessionAction = defineFormAction(
  {
    roles: managers,
    input: z.object({
      programmeId: id,
      sessionId: id,
      attendanceId: id,
      minutes: z.coerce.number().int("Enter whole minutes.").min(0).max(1440),
      reason: z.string().trim().min(3, "Give a reason of a few words.").max(500),
    }),
  },
  async (input, caller) => {
    await adjustSessionHours({ caller }, input.attendanceId, input.minutes, input.reason);
    return done(`/team/programmes/${input.programmeId}/sessions/${input.sessionId}`, "SessionSheet", "adjusted");
  },
);
