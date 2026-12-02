"use server";

import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { givePass } from "@/access/checkin-pass";
import { defineFormAction, definePublicFormAction, UserError } from "@/access/define";
import { checkInCarried, displayForShortCode, startCheckIn, stopCheckIn } from "@/data/checkin";

// CHK-1 to CHK-6. Staff start and stop a check-in display; volunteers type
// the short code when they can't scan.

const id = z.uuid();
/** Where staff go back to: a roster or a session sheet. */
const back = z.string().regex(/^\/team\/(events|programmes)\/[0-9a-f-]{36}(\/roster|\/sessions\/[0-9a-f-]{36})$/);

export const startCheckInAction = defineFormAction(
  { roles: ["admin", "staff"], input: z.union([z.object({ eventId: id }), z.object({ sessionId: id })]) },
  async (target, caller) => {
    const outcome = await startCheckIn({ caller }, target);
    if (typeof outcome === "string") throw new UserError((await getTranslations("CheckIn"))(`startError.${outcome}`));
    // CHK-2: the display opens on this device; its page gives the link for another.
    redirect(`/check-in/display/${outcome.displayId}`);
  },
);

export const stopCheckInAction = defineFormAction(
  { roles: ["admin", "staff"], input: z.object({ displayId: id, back, confirm: z.literal("on", { error: "Tick the box to confirm." }) }) },
  async ({ displayId, back: path }, caller) => {
    await stopCheckIn({ caller }, displayId);
    redirect(`${path}?checkin=stopped`);
  },
);

/** CHK-4: the short code, typed. Signed out, a current code earns a pass and goes to sign-in. */
export const checkInWithCode = definePublicFormAction({ input: z.object({ code: z.string().trim().min(4, "Type the code on the screen.").max(20) }) }, async ({ code }, caller) => {
  const displayId = await displayForShortCode({}, code);
  if (!displayId) return { errors: { code: (await getTranslations("CheckIn"))("codeWrong") }, values: { code } };
  if (caller.kind !== "person") {
    await givePass(displayId);
    redirect(`/sign-in?checkin=${displayId}`);
  }
  if (caller.role !== "volunteer") redirect(`/check-in/result/${displayId}?r=team`);
  const outcome = await checkInCarried({ caller }, displayId);
  redirect(`/check-in/result/${displayId}?r=${outcome}`);
});
