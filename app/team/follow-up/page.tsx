import { getFormatter, getTranslations } from "next-intl/server";
import { definePage } from "@/access/define";
import { followedUp } from "@/actions/followup";
import { listFollowUps } from "@/data/followup";
import { Form, Hidden, TextArea } from "@/ui/form";
import { PageTitle, Section } from "@/ui/page";

// ENG-4 to ENG-6: regulars who seem to have stopped, for admins and staff
// to get in touch with. The volunteer never sees this, and isn't emailed by it.
export default definePage({ roles: ["admin", "staff"] }, async function FollowUpPage({ caller, searchParams }) {
  const t = await getTranslations("FollowUp");
  const c = await getTranslations("Common");
  const format = await getFormatter();
  const { open, done } = await listFollowUps({ caller });
  const day = (d: Date) => format.dateTime(d, { dateStyle: "medium" });
  return (
    <>
      <PageTitle lead={t("lead")}>{t("title")}</PageTitle>
      {(await searchParams).done ? (
        <p role="status" className="rounded-md bg-ok-soft px-3 py-2">
          {t("done")}
        </p>
      ) : null}
      <Section title={t("openTitle", { n: open.length })} id="open">
        {open.length ? (
          <ul className="flex flex-col gap-6">
            {open.map((e) => (
              <li key={e.id} className="grid gap-4 border-b border-line pb-6 last:border-0 md:grid-cols-[1fr_1fr]">
                <div className="flex flex-col gap-1">
                  <span className="text-lg font-semibold">{e.name}</span>
                  <span>{e.kind === "programme" ? t("reasonProgramme", { programme: e.programme ?? "" }) : t("reasonEvents")}</span>
                  <span className="text-sm text-muted">{t("lastCame", { date: day(e.lastAttendedAt) })}</span>
                  <span className="text-sm" dir="ltr">
                    {e.email}
                    {e.phone ? ` · ${e.phone}` : ""}
                  </span>
                </div>
                <Form action={followedUp} submit={t("mark")} pendingLabel={c("working")}>
                  <Hidden name="followUpId" value={e.id} />
                  <TextArea name="note" label={t("note")} hint={t("noteHint")} rows={2} />
                </Form>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted">{t("none")}</p>
        )}
      </Section>
      {done.length ? (
        <Section title={t("doneTitle")} id="done">
          <ul className="flex flex-col gap-3">
            {done.map((e) => (
              <li key={e.id} className="flex flex-col gap-1 border-b border-line pb-3 last:border-0">
                <span className="font-medium">{e.name}</span>
                <span className="text-sm text-muted">{t("doneBy", { name: e.closedBy ?? "", date: day(e.closedAt!) })}</span>
                {e.note ? <span className="text-sm">{e.note}</span> : null}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
    </>
  );
});
