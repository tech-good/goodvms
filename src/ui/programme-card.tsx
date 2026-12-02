import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import type { PortalProgramme } from "@/data/programmes-portal";

/** PRG-4: a programme in a list: its schedule, place and next session. */
export async function ProgrammeCard({ programme }: { programme: PortalProgramme }) {
  const t = await getTranslations("PortalProgrammes");
  const p = await getTranslations("Portal");
  const format = await getFormatter();
  const next = programme.next[0];
  return (
    <li className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-5">
      <h3 className="text-lg font-semibold text-balance">
        <Link href={programme.path} className="text-accent underline-offset-2 hover:underline">
          {programme.title}
        </Link>
      </h3>
      <p className="text-sm">{programme.scheduleText}</p>
      <p className="text-sm text-muted">{programme.location}</p>
      {next ? (
        <p className="text-sm">
          {t("next")}: <time dateTime={next.startsAt.toISOString()}>{format.dateTime(next.startsAt, { timeZone: programme.timeZone, weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</time>
        </p>
      ) : null}
      <div className="mt-auto flex flex-wrap items-center gap-2 pt-2 text-sm">
        {programme.full ? <span className="rounded-full bg-danger-soft px-2 py-0.5 font-medium text-danger">{t("full")}</span> : null}
        {programme.visibility === "volunteers" ? <span className="rounded-full border border-line px-2 py-0.5">{p("volunteersOnly")}</span> : null}
        {programme.tags.map((tag) => (
          <span key={tag} className="rounded-full border border-line px-2 py-0.5 text-muted">
            {tag}
          </span>
        ))}
      </div>
    </li>
  );
}
