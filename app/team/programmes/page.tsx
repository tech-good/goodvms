import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { definePage } from "@/access/define";
import { listTeamProgrammes } from "@/data/programmes";
import { ButtonLink, PageTitle } from "@/ui/page";

// PRG-1: the team's list of programmes, current or ended.
export default definePage({ roles: ["admin", "staff", "viewer"] }, async function TeamProgrammes({ caller, searchParams }) {
  const q = await searchParams;
  const past = q.when === "past";
  const page = Number(typeof q.page === "string" ? q.page : 1) || 1;
  const t = await getTranslations("TeamProgrammes");
  const format = await getFormatter();
  const { programmes, hasMore } = await listTeamProgrammes({ caller }, { past, page });
  const tab = (active: boolean) => `rounded-md px-3 py-1 font-medium ${active ? "bg-accent text-accent-ink" : "underline underline-offset-2"}`;
  return (
    <>
      <PageTitle lead={t("lead")}>{t("title")}</PageTitle>
      <div className="flex flex-wrap items-center gap-3">
        <Link href="/team/programmes" className={tab(!past)} aria-current={!past ? "page" : undefined}>
          {t("current")}
        </Link>
        <Link href="/team/programmes?when=past" className={tab(past)} aria-current={past ? "page" : undefined}>
          {t("past")}
        </Link>
        {caller.role !== "viewer" ? (
          <div className="ms-auto">
            <ButtonLink href="/team/programmes/new">{t("new")}</ButtonLink>
          </div>
        ) : null}
      </div>
      {programmes.length ? (
        <div className="overflow-x-auto rounded-lg border border-line bg-surface">
          <table className="data-table w-full border-collapse">
            <thead>
              <tr className="border-b border-line">
                {[t("programme"), t("schedule"), t("next"), t("members")].map((h) => (
                  <th key={h} scope="col" className="p-3 text-start font-semibold">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {programmes.map((p) => (
                <tr key={p.id} className="border-b border-line align-top last:border-0">
                  <td className="p-3">
                    <Link href={`/team/programmes/${p.id}`} className="font-medium text-accent underline-offset-2 hover:underline">
                      {p.title}
                    </Link>
                    {p.visibility === "volunteers" ? <span className="ms-2 text-sm text-muted">{t("visibility.volunteers")}</span> : null}
                    {p.status === "cancelled" ? <span className="ms-2 text-sm font-medium text-danger">{t("statuses.cancelled")}</span> : null}
                  </td>
                  <td className="p-3 text-sm">{p.scheduleText}</td>
                  <td className="p-3 tabular-nums">
                    {p.nextSession ? format.dateTime(p.nextSession.startsAt, { timeZone: p.timeZone, dateStyle: "medium", timeStyle: "short" }) : <span className="text-muted">{t("noNext")}</span>}
                  </td>
                  <td className="p-3 tabular-nums">{p.memberLimit ? t("membersOf", { members: p.members, limit: p.memberLimit }) : p.members}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-muted">{t("none")}</p>
      )}
      {hasMore ? (
        <Link href={`/team/programmes?${past ? "when=past&" : ""}page=${page + 1}`} className="underline underline-offset-2">
          {t("more")} →
        </Link>
      ) : null}
    </>
  );
});
