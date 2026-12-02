import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { definePage } from "@/access/define";
import { prepareExport } from "@/actions/privacy";
import { listVolunteers } from "@/data/privacy";
import { ExportForm } from "@/ui/export-form";
import { PageTitle, Section } from "@/ui/page";

// PRV-5, STF-3: finding a volunteer's record. ACC-7: the bulk export.
export default definePage({ roles: ["admin", "staff"] }, async function Volunteers({ caller, searchParams }) {
  const q = await searchParams;
  const query = typeof q.q === "string" ? q.q.slice(0, 100) : "";
  const page = Number(typeof q.page === "string" ? q.page : 1) || 1;
  const t = await getTranslations("Volunteers");
  const c = await getTranslations("Common");
  const format = await getFormatter();
  const { volunteers, total, hasMore } = await listVolunteers({ caller }, { query, page });
  return (
    <>
      <PageTitle lead={t("lead")}>{t("title")}</PageTitle>
      {q.erased ? (
        <p role="status" className="rounded-md bg-ok-soft px-3 py-2">
          {t("erased")}
        </p>
      ) : null}
      <form method="get" className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1">
          <span className="font-medium">{t("search")}</span>
          <input name="q" defaultValue={query} className="rounded-md border border-line bg-surface px-3 py-2" />
        </label>
        <button type="submit" className="rounded-md bg-accent px-4 py-2 font-medium text-accent-ink">
          {t("searchSubmit")}
        </button>
      </form>
      <p className="text-muted">{t("count", { count: total })}</p>
      {volunteers.length ? (
        <div className="overflow-x-auto rounded-lg border border-line bg-surface">
          <table className="data-table w-full border-collapse">
            <thead>
              <tr className="border-b border-line">
                {[t("name"), t("email"), t("lastActive")].map((h) => (
                  <th key={h} scope="col" className="p-3 text-start font-semibold">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {volunteers.map((v) => (
                <tr key={v.id} className="border-b border-line last:border-0">
                  <td className="p-3">
                    <Link href={`/team/volunteers/${v.id}`} className="font-medium text-accent underline-offset-2 hover:underline">
                      {v.name}
                    </Link>
                  </td>
                  <td className="p-3" dir="ltr">
                    {v.email}
                  </td>
                  <td className="p-3 tabular-nums">{v.lastActiveAt ? format.relativeTime(v.lastActiveAt) : t("never")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {hasMore ? (
        <Link href={`/team/volunteers?${new URLSearchParams({ q: query, page: String(page + 1) })}`} className="underline underline-offset-2">
          {t("next")}
        </Link>
      ) : null}
      {caller.role === "admin" ? (
        <Section title={t("export")} id="export">
          <p className="text-muted">{t("exportLead")}</p>
          <ExportForm action={prepareExport} labels={{ prepare: t("exportPrepare"), ready: t("exportReady"), download: t("exportDownload"), working: c("working") }} />
        </Section>
      ) : null}
    </>
  );
});
