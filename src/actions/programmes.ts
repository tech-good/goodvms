"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { defineFormAction, UserError, type FormState } from "@/access/define";
import { appOrigin } from "@/access/cookies";
import {
  cancelProgramme,
  changeSession,
  createProgramme,
  programmeInput,
  sessionChangeInput,
  setSessionCancelled,
  updateProgramme,
  type ProgrammeInput,
} from "@/data/programmes";

// Staff manage programmes and their sessions (PRG-1 to PRG-6).

const managers = ["admin", "staff"] as const;
const id = z.uuid();

function fieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) out[String(issue.path[0] ?? "form")] ??= issue.message;
  return out;
}

export const createProgrammeAction = defineFormAction({ roles: managers, input: z.looseObject({}) }, async (input, caller): Promise<FormState> => {
  const parsed = programmeInput.safeParse(input);
  if (!parsed.success) return { errors: fieldErrors(parsed.error), values: input as Record<string, string> };
  const programmeId = await createProgramme({ caller }, input as unknown as ProgrammeInput);
  redirect(`/team/programmes/${programmeId}`);
});

export const saveProgramme = defineFormAction({ roles: managers, input: z.looseObject({ programmeId: id }) }, async (input, caller): Promise<FormState> => {
  const parsed = programmeInput.safeParse(input);
  if (!parsed.success) return { errors: fieldErrors(parsed.error), values: input as Record<string, string> };
  const t = await getTranslations("TeamProgrammes");
  const result = await updateProgramme({ caller }, input.programmeId, input as unknown as ProgrammeInput, appOrigin());
  if (result === "limit-below-members") return { errors: { memberLimit: t("problems.limit-below-members") }, values: input as Record<string, string> };
  if (result !== "saved") throw new UserError(t(`problems.${result}`));
  revalidatePath(`/team/programmes/${input.programmeId}`);
  return { ok: true, data: { notice: t("saved") } };
});

export const cancelProgrammeAction = defineFormAction(
  { roles: managers, input: z.object({ programmeId: id, confirm: z.literal("on", { error: "Tick the box to confirm." }) }) },
  async (input, caller) => {
    await cancelProgramme({ caller }, input.programmeId);
    revalidatePath(`/team/programmes/${input.programmeId}`);
    redirect(`/team/programmes/${input.programmeId}`);
  },
);

export const skipSession = defineFormAction(
  { roles: managers, input: z.object({ programmeId: id, sessionId: id, cancelled: z.enum(["true", "false"]) }) },
  async (input, caller): Promise<FormState> => {
    const t = await getTranslations("TeamProgrammes");
    const result = await setSessionCancelled({ caller }, input.sessionId, input.cancelled === "true", appOrigin());
    if (result !== "saved") throw new UserError(t(`problems.${result}`));
    revalidatePath(`/team/programmes/${input.programmeId}`);
    return { ok: true, data: { notice: t("sessionSaved") } };
  },
);

export const changeSessionAction = defineFormAction(
  { roles: managers, input: z.looseObject({ programmeId: id, sessionId: id }) },
  async (input, caller): Promise<FormState> => {
    const parsed = sessionChangeInput.safeParse(input);
    if (!parsed.success) return { errors: fieldErrors(parsed.error), values: input as Record<string, string> };
    const t = await getTranslations("TeamProgrammes");
    const result = await changeSession({ caller }, input.sessionId, parsed.data, appOrigin());
    if (result !== "saved") throw new UserError(t(`problems.${result}`));
    revalidatePath(`/team/programmes/${input.programmeId}`);
    return { ok: true, data: { notice: t("sessionSaved") } };
  },
);
