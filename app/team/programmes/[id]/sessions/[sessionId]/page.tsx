import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { definePage } from "@/access/define";
import { adjustSessionAction, markSessionAction } from "@/actions/members";
import { getSessionSheet } from "@/data/members";
import { SessionRowControls, type SessionRowLabels } from "@/ui/programme-rows";
import { PageTitle, Section, TextLink } from "@/ui/page";
import { CheckInPanel } from "@/ui/checkin-panel";

// HRS-1, HRS-2, PRG-7, STF-3: who to expect at one session, and their attendance.
export default definePage({ roles: ["admin", "staff", "viewer"] }, async function SessionPage({ caller, params, searchParams }) {
  const { id, sessionId } = (await params) as { id: string; sessionId: string };
  const sheet = await getSessionSheet({ caller }, sessionId);
  if (!sheet || sheet.programme.id !== id) notFound();
  const t = await getTranslations("SessionSheet");
  const r = await getTranslations("Roster");
  const c = await getTranslations("Common");
  const format = await getFormatter();
  const manage = caller.role !== "viewer";
  const { programme, session } = sheet;
  const skipped = session.status === "cancelled";
  const hours = (m: number) => format.number(m / 60, { maximumFractionDigits: 1 });
  const labels: SessionRowLabels = {
    attendance: r("attendance"),
    mark: { attended: t("mark.attended"), absent: t("mark.absent"), unmarked: t("mark.unmarked") },
    markSubmit: t("markSubmit"),
    adjust: r("adjust"),
    minutes: r("minutes"),
    reason: r("reason"),
    adjustSubmit: r("adjustSubmit"),
    working: c("working"),
  };
  const actions = { mark: markSessionAction, adjust: adjustSessionAction };
  const when = format.dateTimeRange(session.startsAt, session.endsAt, { timeZone: programme.timeZone, dateStyle: "full", timeStyle: "short" });

  return (
    <>
      <PageTitle lead={`${when} · ${session.place}`}>
        {t("title")}: {programme.title}
      </PageTitle>
      <div className="flex flex-wrap gap-4">
        <TextLink href={`/team/programmes/${programme.id}`}>{programme.title}</TextLink>
        <TextLink href={`/team/programmes/${programme.id}/members`}>{(await getTranslations("ProgrammeMembers"))("link")}</TextLink>
      </div>
      {skipped ? <p className="rounded-md bg-danger-soft px-3 py-2 font-medium text-danger">{t("skipped")}</p> : null}
      <p className="text-muted">{manage ? t("lead") : r("namesOnly")}</p>
      {manage && !session.started && !skipped ? <p className="text-sm text-muted">{t("notStarted")}</p> : null}
      {!skipped && programme.status === "active" ? (
        <CheckInPanel
          caller={caller}
          target={{ sessionId: session.id }}
          back={`/team/programmes/${programme.id}/sessions/${session.id}`}
          endsAt={session.endsAt}
          timeZone={programme.timeZone}
          stopped={(await searchParams).checkin === "stopped"}
        />
      ) : null}

      <Section title={t("link")} id="sheet">
        {sheet.entries.length ? (
          <ul className="flex flex-col gap-4">
            {sheet.entries.map((e) => (
              <li key={e.personId} className="grid gap-4 border-b border-line pb-4 last:border-0 md:grid-cols-[3fr_2fr]">
                <div className="flex flex-col gap-1">
                  <span className="font-semibold">{e.name}</span>
                  <span className="text-sm">
                    {t(`mark.${e.status ?? "unmarked"}`)}
                    {e.status === "attended" && e.minutes !== null ? ` · ${hours(e.minutes)} h` : ""}
                    {e.adjustmentReason ? ` · ${e.adjustmentReason}` : ""}
                  </span>
                  {e.extra ? <span className="text-sm text-muted">{t("extra")}</span> : null}
                  {e.email ? (
                    <span className="text-sm" dir="ltr">
                      {e.email}
                      {e.phone ? ` · ${e.phone}` : ""}
                    </span>
                  ) : null}
                  {e.emergencyContacts?.length ? <span className="text-sm">{r("emergency", { contacts: e.emergencyContacts.map((x) => `${x.name} ${x.phone}`).join("; ") })}</span> : null}
                  {e.healthNotes ? <span className="text-sm font-medium">{r("health", { notes: e.healthNotes })}</span> : null}
                </div>
                {manage && session.started && !skipped ? (
                  <SessionRowControls
                    programmeId={programme.id}
                    sessionId={session.id}
                    personId={e.personId}
                    status={e.status}
                    minutes={e.minutes ?? session.scheduledMinutes}
                    attendanceId={e.attendanceId}
                    labels={labels}
                    actions={actions}
                  />
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted">{t("empty")}</p>
        )}
      </Section>
    </>
  );
});
