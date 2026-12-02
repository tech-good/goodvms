"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { defineFormAction, definePublicFormAction, UserError } from "@/access/define";
import { appOrigin } from "@/access/cookies";
import { announce, messageEventVolunteers, messageInput, setOwnEmailPreferences, unsubscribe } from "@/data/messaging";

// Messages from staff (EML-4), announcements and opting out of them (EML-5).

const senders = ["admin", "staff"] as const;

export const sendEventMessage = defineFormAction({ roles: senders, input: messageInput.extend({ eventId: z.uuid() }) }, async (input, caller) => {
  const count = await messageEventVolunteers({ caller }, input.eventId, input, appOrigin());
  return { ok: true, data: { notice: (await getTranslations("Messages"))("sent", { count }) } };
});

export const sendAnnouncement = defineFormAction({ roles: senders, input: messageInput.extend({ confirm: z.literal("on", { error: "Tick the box to confirm." }) }) }, async (input, caller) => {
  const count = await announce({ caller }, input, appOrigin());
  return { ok: true, data: { notice: (await getTranslations("Messages"))("sent", { count }) } };
});

// EML-5, ENG-2: announcements and thank-yous, each optional.
export const setEmailPreferences = defineFormAction(
  { roles: ["volunteer"], input: z.object({ receive: z.enum(["yes", "no"]), thanks: z.enum(["yes", "no"]).optional().default("yes") }) },
  async ({ receive, thanks }, caller) => {
  await setOwnEmailPreferences({ caller }, { announcements: receive === "yes", thankYous: thanks === "yes" });
  revalidatePath("/me");
  return { ok: true, data: { notice: (await getTranslations("Common"))("saved") } };
  },
);

export const unsubscribeFromLink = definePublicFormAction({ input: z.object({ token: z.string().min(40).max(200) }) }, async ({ token }) => {
  if (!(await unsubscribe({}, token))) throw new UserError((await getTranslations("Unsubscribe"))("invalid"));
  return { ok: true };
});
