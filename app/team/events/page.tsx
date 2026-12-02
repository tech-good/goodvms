import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { definePage } from "@/access/define";
import { listTeamEvents } from "@/data/events";
import { ButtonLink, PageTitle } from "@/ui/page";

// EVT-1: the team's list of events, upcoming or past.
export default definePage({ roles: ["admin", "staff", "viewer"] }, async function TeamEvents({ caller, searchParams }) {
  const q = await searchParams;
  const past = q.when === "past";
  const page = Number(typeof q.page === "string" ? q.page : 1) || 1;
  const t = await getTranslations("TeamEvents");
  const format = await getFormatter();
  const { events, hasMore } = await listTeamEvents({ caller }, { past, page });
  const tab = (active: boolean) => `rounded-md px-3 py-1 font-medium ${active ? "bg-accent text-accent-ink" : "underline underline-offset-2"}`;
  return (
    <>
      <PageTitle lead={t("lead")}>{t("title")}</PageTitle>
      <div className="flex flex-wrap items-center gap-3">
        <Link href="/team/events" className={tab(!past)} aria-current={!past ? "page" : undefined}>
          {t("upcoming")}
        </Link>
        <Link href="/team/events?when=past" className={tab(past)} aria-current={past ? "page" : undefined}>
          {t("past")}
        </Link>
        {caller.role !== "viewer" ? (
          <div className="ms-auto">
            <ButtonLink href="/team/events/new">{t("new")}</ButtonLink>
          </div>
        ) : null}
      </div>
      {events.length ? (
        <div className="overflow-x-auto rounded-lg border border-line bg-surface">
          <table className="data-table w-full border-collapse">
            <thead>
              <tr className="border-b border-line">
                {[t("date"), t("event"), t("status"), t("places")].map((h) => (
                  <th key={h} scope="col" className="p-3 text-start font-semibold">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {events.map((e) => {
                const capacity = e.roles.reduce((n, r) => n + r.capacity, 0);
                const taken = e.roles.reduce((n, r) => n + r.taken, 0);
                return (
                  <tr key={e.id} className="border-b border-line last:border-0">
                    <td className="nowrap p-3 tabular-nums">{format.dateTime(e.startsAt, { timeZone: e.timeZone, dateStyle: "medium", timeStyle: "short" })}</td>
                    <td className="p-3">
                      <Link href={`/team/events/${e.id}`} className="font-medium text-accent underline-offset-2 hover:underline">
                        {e.title}
                      </Link>
                      {e.visibility === "volunteers" ? <span className="ms-2 text-sm text-muted">{t("visibility.volunteers")}</span> : null}
                    </td>
                    <td className="p-3">{t(`statuses.${past && e.status === "scheduled" ? "done" : e.status}`)}</td>
                    <td className="nowrap p-3 tabular-nums">{t("takenOf", { taken, capacity })}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-muted">{t("none")}</p>
      )}
      {hasMore ? (
        <Link href={`/team/events?${past ? "when=past&" : ""}page=${page + 1}`} className="underline underline-offset-2">
          {t(past ? "older" : "later")} →
        </Link>
      ) : null}
    </>
  );
});
