import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { definePublic } from "@/access/define";
import { listPortalProgrammes, programmeTags } from "@/data/programmes-portal";
import { organisationName } from "@/data/public";
import { portalMetadata } from "@/ui/metadata";
import { PageTitle } from "@/ui/page";
import { ProgrammeCard } from "@/ui/programme-card";

type Search = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

// PRG-4, PUB-1, PUB-2: current programmes, by category. Filtered and later
// pages stay out of search engines; the plain list is canonical.
export async function generateMetadata({ searchParams }: { searchParams: Promise<Search> }): Promise<Metadata> {
  const q = await searchParams;
  const t = await getTranslations("PortalProgrammes");
  const filtered = Boolean(one(q.tag) || (one(q.page) ?? "1") !== "1");
  return portalMetadata({ title: t("title"), description: t("lead"), path: "/programmes", siteName: (await organisationName()) || t("title"), index: !filtered });
}

export default definePublic(async function Programmes({ caller, searchParams }) {
  const q = await searchParams;
  const t = await getTranslations("PortalProgrammes");
  const p = await getTranslations("Portal");
  const filter = { tag: one(q.tag), page: Number(one(q.page) ?? 1) || 1 };
  const { programmes, hasMore, page } = await listPortalProgrammes({ caller }, filter);
  const tags = await programmeTags({ caller });
  const link = (n: number) => `/programmes?${new URLSearchParams(Object.entries({ ...filter, page: String(n) }).filter(([, v]) => v !== undefined && v !== "") as [string, string][])}`;
  return (
    <>
      <PageTitle lead={t("lead")}>{t("title")}</PageTitle>
      {tags.length > 1 ? (
        <form method="get" action="/programmes" aria-label={p("filters")} className="flex flex-wrap items-end gap-4 rounded-lg border border-line bg-surface p-4">
          <label className="flex flex-col gap-1">
            <span className="font-medium">{t("tag")}</span>
            <select name="tag" defaultValue={filter.tag ?? ""} className="rounded-md border border-line bg-surface px-3 py-2">
              <option value="">{t("allTags")}</option>
              {tags.map((tag) => (
                <option key={tag} value={tag}>
                  {tag}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className="rounded-md bg-accent px-4 py-2 font-medium text-accent-ink">
            {t("filter")}
          </button>
          {filter.tag ? (
            <Link href="/programmes" className="py-2 underline underline-offset-2">
              {p("clear")}
            </Link>
          ) : null}
        </form>
      ) : null}
      {programmes.length ? (
        <ul className="grid gap-4 sm:grid-cols-2">
          {programmes.map((x) => (
            <ProgrammeCard key={x.id} programme={x} />
          ))}
        </ul>
      ) : (
        <p className="text-muted">{t("none")}</p>
      )}
      <nav aria-label={t("title")} className="flex justify-between gap-4">
        {page > 1 ? <Link href={link(page - 1)} className="underline underline-offset-2">{p("previous")}</Link> : <span />}
        {hasMore ? <Link href={link(page + 1)} className="underline underline-offset-2">{p("next")}</Link> : null}
      </nav>
    </>
  );
});
