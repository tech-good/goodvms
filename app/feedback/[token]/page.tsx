import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { definePublic } from "@/access/define";
import { giveFeedback } from "@/actions/followup";
import { feedbackPrompt } from "@/data/followup";
import { FeedbackForm } from "@/ui/feedback-form";
import { Narrow, PageTitle, TextLink } from "@/ui/page";

export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };

// ENG-3: "How was it?", from the thank-you email. Opening the page records
// nothing; a button does. The link works for 30 days.
export default definePublic(async function Feedback({ params, caller }) {
  const { token } = (await params) as { token: string };
  const t = await getTranslations("Feedback");
  const c = await getTranslations("Common");
  const prompt = await feedbackPrompt({}, token);
  if (!prompt) {
    return (
      <Narrow>
        <PageTitle lead={t("expired")}>{t("title")}</PageTitle>
      </Narrow>
    );
  }
  return (
    <Narrow>
      <PageTitle lead={t("lead", { activity: prompt.title, when: prompt.when })}>{t("title")}</PageTitle>
      <FeedbackForm
        action={giveFeedback}
        token={token}
        current={prompt.rating}
        labels={{ question: t("question"), great: t("great"), ok: t("ok"), notGreat: t("notGreat"), comment: t("comment"), commentHint: t("commentHint"), sendComment: t("sendComment"), working: c("working") }}
      />
      <p className="text-sm text-muted">{t("privacy")}</p>
      {caller.kind === "person" && caller.role === "volunteer" ? <TextLink href="/me#hours">{t("hours")}</TextLink> : null}
    </Narrow>
  );
});
