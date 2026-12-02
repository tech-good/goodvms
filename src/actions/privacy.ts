"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { defineFormAction, UserError, type FormState } from "@/access/define";
import { COOKIES, clearCookie } from "@/access/cookies";
import { correctVolunteer, eraseOwnAccount, eraseVolunteer } from "@/data/privacy";

// Erasure (PRV-6), corrections (PRV-5) and preparing a bulk export (ACC-7).

const confirm = z.literal("on", { error: "Tick the box to confirm." });

export const eraseMe = defineFormAction({ roles: ["volunteer"], input: z.object({ confirm }) }, async (_input, caller) => {
  await eraseOwnAccount({ caller });
  await clearCookie(COOKIES.session);
  redirect("/?erased=1");
});

export const correct = defineFormAction({ roles: ["admin", "staff"], input: z.looseObject({ personId: z.uuid() }) }, async (input, caller): Promise<FormState> => {
  const result = await correctVolunteer({ caller }, input.personId, input);
  if (result) return { errors: result.invalid, values: input as Record<string, string> };
  revalidatePath(`/team/volunteers/${input.personId}`);
  return { ok: true, data: { notice: (await getTranslations("Volunteers"))("corrected") } };
});

export const eraseAsAdmin = defineFormAction({ roles: ["admin"], stepUp: true, input: z.object({ personId: z.uuid(), confirm }) }, async (input, caller) => {
  if (!(await eraseVolunteer({ caller }, input.personId))) throw new UserError((await getTranslations("Members"))("notFound"));
  redirect("/team/volunteers?erased=1");
});

/** ACC-7: checks for a fresh code, then offers the download, which checks again. */
export const prepareExport = defineFormAction({ roles: ["admin"], stepUp: true, input: z.object({}) }, async () => ({ ok: true }));
