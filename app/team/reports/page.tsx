import { getFormatter, getTranslations } from "next-intl/server";
import { definePage } from "@/access/define";
import { hoursReport } from "@/data/participation";
import { getSettings } from "@/data/settings";
import { toInstant } from "@/domain/events";
import { PageTitle, Section } from "@/ui/page";

const ISO = /^\d{4}-\d{2}-\d{2}$/;

// HRS-4: hours by month and by event, without names, for every team role.
export default definePage({ roles: ["admin", "staff", "viewer"] }, async function Reports({ caller, searchParams }) {
  const q = await searchParams;
  const t = await getTranslations("Reports");
  const format = await getFormatter();
  const { timeZone } = await getSettings({ caller });
  const today = new Date().toISOString().slice(0, 10);
  const yearAgo = new Date(Date.now() - 365 * 86_400_000).toISOString().slice(0, 10);
  const from = typeof q.from === "string" && ISO.test(q.from) ? q.from : yearAgo;
  const to = typeof q.to === "string" && ISO.test(q.to) ? q.to : today;
  const report = await hoursReport({ caller }, { from: toInstant(from, "00:00", timeZone), to: new Date(toInstant(to, "00:00", timeZone).getTime() + 86_400_000) });
  const hours = (m: number) => format.number(m / 60, { maximumFractionDigits: 1 });
  const input = "rounded-md border border-line bg-surface px-3 py-2";
  const th = "p-3 text-start font-semibold";
  const thNum = "p-3 text-end font-semibold";
  const num = "p-3 text-end tabular-nums";
  return (
    <>
      <PageTitle lead={t("lead")}>{t("title")}</PageTitle>
      <form method="get" className="flex flex-wrap items-end gap-4 rounded-lg border border-line bg-surface p-4">
        <label className="flex flex-col gap-1">
          <span className="font-medium">{t("from")}</span>
          <input type="date" name="from" defaultValue={from} className={input} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="font-medium">{t("to")}</span>
          <input type="date" name="to" defaultValue={to} className={input} />
        </label>
        <button type="submit" className="rounded-md bg-accent px-4 py-2 font-medium text-accent-ink">
          {t("show")}
        </button>
      </form>
      {report.byEvent.length || report.byProgramme.length ? (
        <>
          <Section title={t("byMonth")} id="by-month">
            <div className="overflow-x-auto">
              <table className="data-table w-full border-collapse">
                <thead>
                  <tr className="border-b border-line">
                    <th scope="col" className={th}>{t("month")}</th>
                    <th scope="col" className={thNum}>{t("events")}</th>
                    <th scope="col" className={thNum}>{t("sessions")}</th>
                    <th scope="col" className={thNum}>{t("attendances")}</th>
                    <th scope="col" className={thNum}>{t("volunteers")}</th>
                    <th scope="col" className={thNum}>{t("hours")}</th>
                  </tr>
                </thead>
                <tbody>
                  {report.byMonth.map((m) => (
                    <tr key={m.month} className="border-b border-line last:border-0">
                      <td className="nowrap p-3">{format.dateTime(new Date(`${m.month}-15T12:00:00Z`), { month: "short", year: "numeric" })}</td>
                      <td className={num}>{m.events}</td>
                      <td className={num}>{m.sessions}</td>
                      <td className={num}>{m.attended}</td>
                      <td className={num}>{m.volunteers}</td>
                      <td className={num}>{hours(m.minutes)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Section>
          {report.byProgramme.length ? (
            <Section title={t("byProgramme")} id="by-programme">
              <div className="overflow-x-auto">
                <table className="data-table w-full border-collapse">
                  <thead>
                    <tr className="border-b border-line">
                      <th scope="col" className={th}>{t("programme")}</th>
                      <th scope="col" className={thNum}>{t("sessions")}</th>
                      <th scope="col" className={thNum}>{t("attended")}</th>
                      <th scope="col" className={thNum}>{t("noShows")}</th>
                      <th scope="col" className={thNum}>{t("hours")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.byProgramme.map((p) => (
                      <tr key={p.programmeId} className="border-b border-line last:border-0">
                        <td className="p-3">{p.title}</td>
                        <td className={num}>{p.sessions}</td>
                        <td className={num}>{p.attended}</td>
                        <td className={num}>{p.absences}</td>
                        <td className={num}>{hours(p.minutes)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Section>
          ) : null}
          {report.byEvent.length ? (
            <Section title={t("byEvent")} id="by-event">
              <div className="overflow-x-auto">
                <table className="data-table w-full border-collapse">
                  <thead>
                    <tr className="border-b border-line">
                      <th scope="col" className={th}>{t("date")}</th>
                      <th scope="col" className={th}>{t("event")}</th>
                      <th scope="col" className={thNum}>{t("attended")}</th>
                      <th scope="col" className={thNum}>{t("noShows")}</th>
                      <th scope="col" className={thNum}>{t("hours")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.byEvent.map((e) => (
                      <tr key={e.eventId} className="border-b border-line last:border-0">
                        <td className="nowrap p-3 tabular-nums">{format.dateTime(e.startsAt, { timeZone: e.timeZone, dateStyle: "medium" })}</td>
                        <td className="p-3">{e.title}</td>
                        <td className={num}>{e.attended}</td>
                        <td className={num}>{e.noShows}</td>
                        <td className={num}>{hours(e.minutes)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Section>
          ) : null}
        </>
      ) : (
        <p className="text-muted">{t("none")}</p>
      )}
    </>
  );
});
