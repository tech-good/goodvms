"use server";

import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { defineFormAction, definePublicFormAction, UserError, type FormState } from "@/access/define";
import { feedbackInput, followedUpInput, markFollowedUp, recordFeedback } from "@/data/followup";

// ENG-3: the rating, from the thank-you email's page, without signing in:
// the link's token is the authority. ENG-5: staff mark names followed up.

export const giveFeedback = definePublicFormAction({ input: feedbackInput }, async (input): Promise<FormState> => {
  const t = await getTranslations("Feedback");
  if ((await recordFeedback({}, input)) === "expired") throw new UserError(t("expired"));
  return { ok: true, data: { notice: input.comment?.trim() ? t("thanksComment") : t("thanks") } };
});

export const followedUp = defineFormAction({ roles: ["admin", "staff"], input: followedUpInput }, async (input, caller): Promise<FormState> => {
  const t = await getTranslations("FollowUp");
  if (!(await markFollowedUp({ caller }, input))) throw new UserError(t("gone"));
  // The entry leaves the list, and its form with it, so the page itself says so.
  redirect("/team/follow-up?done=1");
});
