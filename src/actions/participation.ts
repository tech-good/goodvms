"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { defineFormAction, UserError, type FormState } from "@/access/define";
import { appOrigin } from "@/access/cookies";
import {
  addToRoster,
  adjustHours,
  cancelOwnSignup,
  markAttendance,
  markRestAttended,
  removeFromRoster,
} from "@/data/participation";

// Taking part: volunteers cancel (SGN-2); staff manage rosters (SGN-5) and
// record attendance and hours (HRS-1, HRS-2).

const managers = ["admin", "staff"] as const;
const id = z.uuid();
const done = async (
  eventId: string,
  key: string,
  ns = "Roster",
): Promise<FormState> => {
  revalidatePath(`/team/events/${eventId}/roster`);
  return { ok: true, data: { notice: (await getTranslations(ns))(key) } };
};

export const cancelMyPlace = defineFormAction(
  { roles: ["volunteer"], input: z.object({ signupId: id }) },
  async ({ signupId }, caller) => {
    const t = await getTranslations("Me");
    const outcome = await cancelOwnSignup({ caller }, signupId, appOrigin());
    if (outcome === "too-late") throw new UserError(t("tooLate"));
    // The cancelled sign-up leaves the list, and its form with it, so the
    // confirmation goes on the page itself.
    redirect("/me?cancelled=1");
  },
);

export const mark = defineFormAction(
  {
    roles: managers,
    input: z.object({
      eventId: id,
      signupId: id,
      status: z.enum(["attended", "no-show", "late-cancellation", "signed-up"]),
    }),
  },
  async (input, caller) => {
    const outcome = await markAttendance(
      { caller },
      input.signupId,
      input.status,
    );
    if (outcome === "not-started")
      throw new UserError((await getTranslations("Roster"))("notStarted"));
    return done(input.eventId, "marked");
  },
);

export const markRest = defineFormAction(
  { roles: managers, input: z.object({ eventId: id }) },
  async (input, caller) => {
    const t = await getTranslations("Roster");
    const outcome = await markRestAttended({ caller }, input.eventId);
    if (outcome === "not-started") throw new UserError(t("notStarted"));
    if (outcome === "not-found") throw new UserError(t("notFound"));
    revalidatePath(`/team/events/${input.eventId}/roster`);
    return { ok: true, data: { notice: t("markedRest", { count: outcome }) } };
  },
);

export const adjust = defineFormAction(
  {
    roles: managers,
    input: z.object({
      eventId: id,
      signupId: id,
      minutes: z.coerce.number().int("Enter whole minutes.").min(0).max(1440),
      reason: z
        .string()
        .trim()
        .min(3, "Give a reason of a few words.")
        .max(500),
    }),
  },
  async (input, caller) => {
    await adjustHours({ caller }, input.signupId, input.minutes, input.reason);
    return done(input.eventId, "adjusted");
  },
);

export const addVolunteer = defineFormAction(
  {
    roles: managers,
    input: z.object({
      eventId: id,
      roleId: id,
      email: z.email({
        error: "Enter an email address, such as name@example.org.",
      }),
    }),
  },
  async (input, caller): Promise<FormState> => {
    const outcome = await addToRoster(
      { caller },
      input.roleId,
      input.email,
      appOrigin(),
    );
    const t = await getTranslations("Roster");
    if (outcome !== "added")
      return {
        errors: { email: t(`outcomes.${outcome}`) },
        values: { email: input.email, roleId: input.roleId },
      };
    return done(input.eventId, "outcomes.added");
  },
);

export const removeVolunteer = defineFormAction(
  { roles: managers, input: z.object({ eventId: id, signupId: id }) },
  async (input, caller) => {
    await removeFromRoster({ caller }, input.signupId, appOrigin());
    return done(input.eventId, "removed");
  },
);
