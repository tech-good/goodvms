import { getFormatter, getTranslations } from "next-intl/server";
import type { PersonCaller } from "@/access/define";
import { feedbackSummary } from "@/data/followup";
import { Section } from "./page";

/** ENG-3: how volunteers rated an event or programme, and what they said, without names. Admins and staff only. */
export async function FeedbackSection({ caller, scope }: { caller: PersonCaller; scope: { eventId: string } | { programmeId: string } }) {
  if (caller.role !== "admin" && caller.role !== "staff") return null;
  const t = await getTranslations("Feedback");
  const format = await getFormatter();
  const { counts, comments } = await feedbackSummary({ caller }, scope);
  const total = counts.great + counts.ok + counts["not-great"];
  return (
    <Section title={t("staffTitle")} id="feedback">
      {total ? (
        <>
          <p className="flex flex-wrap gap-x-6 gap-y-1 font-medium">
            <span>😀 {t("countGreat", { n: counts.great })}</span>
            <span>🙂 {t("countOk", { n: counts.ok })}</span>
            <span>🙁 {t("countNotGreat", { n: counts["not-great"] })}</span>
          </p>
          {comments.length ? (
            <ul className="flex flex-col gap-3">
              {comments.map((c, i) => (
                <li key={i} className="flex flex-col gap-1 border-b border-line pb-3 last:border-0">
                  <span>“{c.comment}”</span>
                  <span className="text-sm text-muted">
                    {t(c.rating === "great" ? "great" : c.rating === "ok" ? "ok" : "notGreat")} · {format.dateTime(c.at, { dateStyle: "medium" })}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      ) : (
        <p className="text-muted">{t("staffNone")}</p>
      )}
    </Section>
  );
}
