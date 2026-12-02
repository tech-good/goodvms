import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { definePublic } from "@/access/define";
import { listPortalEvents, portalTags } from "@/data/events";
import { organisationName } from "@/data/public";
import { EventCard } from "@/ui/event-card";
import { portalMetadata } from "@/ui/metadata";
import { PageTitle } from "@/ui/page";

type Search = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

// PUB-1, PUB-2: upcoming events, filtered by date and category. Filtered
// and later pages stay out of search engines; the plain list is canonical.
export async function generateMetadata({ searchParams }: { searchParams: Promise<Search> }): Promise<Metadata> {
  const q = await searchParams;
  const t = await getTranslations("Portal");
  const filtered = Boolean(one(q.from) || one(q.to) || one(q.tag) || (one(q.page) ?? "1") !== "1");
  return portalMetadata({ title: t("eventsTitle"), description: t("eventsLead"), path: "/events", siteName: (await organisationName()) || t("eventsTitle"), index: !filtered });
}

export default definePublic(async function Events({ caller, searchParams }) {
  const q = await searchParams;
  const t = await getTranslations("Portal");
  const filter = { from: one(q.from), to: one(q.to), tag: one(q.tag), page: Number(one(q.page) ?? 1) || 1 };
  const { events, hasMore, page } = await listPortalEvents({ caller }, filter);
  const tags = await portalTags({ caller });
  const link = (p: number) => `/events?${new URLSearchParams(Object.entries({ ...filter, page: String(p) }).filter(([, v]) => v !== undefined && v !== "") as [string, string][])}`;
  const input = "rounded-md border border-line bg-surface px-3 py-2";
  return (
    <>
      <PageTitle lead={t("eventsLead")}>{t("eventsTitle")}</PageTitle>
      <form method="get" action="/events" aria-label={t("filters")} className="flex flex-wrap items-end gap-4 rounded-lg border border-line bg-surface p-4">
        <label className="flex flex-col gap-1">
          <span className="font-medium">{t("from")}</span>
          <input type="date" name="from" defaultValue={filter.from} className={input} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="font-medium">{t("to")}</span>
          <input type="date" name="to" defaultValue={filter.to} className={input} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="font-medium">{t("tag")}</span>
          <select name="tag" defaultValue={filter.tag ?? ""} className={input}>
            <option value="">{t("anyTag")}</option>
            {tags.map((tag) => (
              <option key={tag} value={tag}>
                {tag}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className="rounded-md bg-accent px-4 py-2 font-medium text-accent-ink">
          {t("apply")}
        </button>
        {filter.from || filter.to || filter.tag ? (
          <Link href="/events" className="py-2 underline underline-offset-2">
            {t("clear")}
          </Link>
        ) : null}
      </form>
      {events.length ? (
        <ul className="grid gap-4 sm:grid-cols-2">
          {events.map((e) => (
            <EventCard key={e.id} event={e} />
          ))}
        </ul>
      ) : (
        <p className="text-muted">{t("none")}</p>
      )}
      <nav aria-label={t("eventsTitle")} className="flex justify-between gap-4">
        {page > 1 ? <Link href={link(page - 1)} className="underline underline-offset-2">{t("previous")}</Link> : <span />}
        {hasMore ? <Link href={link(page + 1)} className="underline underline-offset-2">{t("next")}</Link> : null}
      </nav>
    </>
  );
});
