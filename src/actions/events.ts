"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { defineFormAction, UserError, type FormState } from "@/access/define";
import { appOrigin } from "@/access/cookies";
import { addRole, cancelEvent, createEvent, eventInput, removeRole, roleInput, updateEvent, updateRole, type RoleChange } from "@/data/events";

// Staff manage events and their roles (EVT-1, EVT-2, EVT-4).

const managers = ["admin", "staff"] as const;
const eventForm = z.looseObject({});
const id = z.uuid();

function fieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) out[String(issue.path[0] ?? "form")] ??= issue.message;
  return out;
}

export const createEventAction = defineFormAction({ roles: managers, input: eventForm }, async (input, caller): Promise<FormState> => {
  const parsed = eventInput.safeParse(input);
  if (!parsed.success) return { errors: fieldErrors(parsed.error), values: input as Record<string, string> };
  const eventId = await createEvent({ caller }, input as unknown as z.input<typeof eventInput>);
  redirect(`/team/events/${eventId}`);
});

export const saveEvent = defineFormAction({ roles: managers, input: z.looseObject({ eventId: id }) }, async (input, caller): Promise<FormState> => {
  const parsed = eventInput.safeParse(input);
  if (!parsed.success) return { errors: fieldErrors(parsed.error), values: input as Record<string, string> };
  const t = await getTranslations("TeamEvents");
  const result = await updateEvent({ caller }, input.eventId, input as unknown as z.input<typeof eventInput>, appOrigin());
  if (result !== "saved") throw new UserError(t("notEditable"));
  revalidatePath(`/team/events/${input.eventId}`);
  return { ok: true, data: { notice: t("saved") } };
});

export const cancelEventAction = defineFormAction(
  { roles: managers, input: z.object({ eventId: id, confirm: z.literal("on", { error: "Tick the box to confirm." }) }) },
  async (input, caller) => {
    await cancelEvent({ caller }, input.eventId, appOrigin());
    revalidatePath(`/team/events/${input.eventId}`);
    redirect(`/team/events/${input.eventId}`);
  },
);

async function explain(result: RoleChange, eventId: string): Promise<FormState> {
  const t = await getTranslations("TeamEvents");
  if (result !== "saved") throw new UserError(t(`roleProblems.${result}`));
  revalidatePath(`/team/events/${eventId}`);
  return { ok: true, data: { notice: t("saved") } };
}

export const addRoleAction = defineFormAction({ roles: managers, input: z.looseObject({ eventId: id }) }, async (input, caller): Promise<FormState> => {
  const parsed = roleInput.safeParse(input);
  if (!parsed.success) return { errors: fieldErrors(parsed.error), values: input as Record<string, string> };
  await addRole({ caller }, input.eventId, parsed.data);
  revalidatePath(`/team/events/${input.eventId}`);
  return { ok: true, data: { notice: (await getTranslations("TeamEvents"))("saved") } };
});

export const saveRole = defineFormAction({ roles: managers, input: z.looseObject({ eventId: id, roleId: id }) }, async (input, caller): Promise<FormState> => {
  const parsed = roleInput.safeParse(input);
  if (!parsed.success) return { errors: fieldErrors(parsed.error), values: input as Record<string, string> };
  return explain(await updateRole({ caller }, input.roleId, parsed.data), input.eventId);
});

export const deleteRole = defineFormAction({ roles: managers, input: z.object({ eventId: id, roleId: id }) }, async (input, caller) =>
  explain(await removeRole({ caller }, input.roleId), input.eventId),
);
