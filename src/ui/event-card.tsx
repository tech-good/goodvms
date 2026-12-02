import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import type { PortalEvent } from "@/data/events";
import { eventPath } from "@/domain/events";

/** When an event happens, in its own time zone. */
export async function EventWhen({ startsAt, endsAt, timeZone }: { startsAt: Date; endsAt: Date; timeZone: string }) {
  const format = await getFormatter();
  return (
    <>
      <time dateTime={startsAt.toISOString()}>{format.dateTime(startsAt, { timeZone, weekday: "long", day: "numeric", month: "long", year: "numeric" })}</time>
      {", "}
      <span className="tabular-nums">{format.dateTimeRange(startsAt, endsAt, { timeZone, hour: "numeric", minute: "2-digit" })}</span>
    </>
  );
}

export async function EventCard({ event }: { event: PortalEvent }) {
  const t = await getTranslations("Portal");
  const free = event.roles.reduce((n, r) => n + r.free, 0);
  return (
    <li className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-5">
      <h3 className="text-lg font-semibold text-balance">
        <Link href={eventPath(event)} className="text-accent underline-offset-2 hover:underline">
          {event.title}
        </Link>
      </h3>
      <p className="text-sm">
        <EventWhen startsAt={event.startsAt} endsAt={event.endsAt} timeZone={event.timeZone} />
      </p>
      <p className="text-sm text-muted">{event.location}</p>
      <div className="mt-auto flex flex-wrap items-center gap-2 pt-2 text-sm">
        {event.roles.length ? (
          <span className={`rounded-full px-2 py-0.5 font-medium ${free ? "bg-ok-soft" : "bg-danger-soft text-danger"}`}>{t("places", { free })}</span>
        ) : null}
        {event.visibility === "volunteers" ? <span className="rounded-full border border-line px-2 py-0.5">{t("volunteersOnly")}</span> : null}
        {event.tags.map((tag) => (
          <span key={tag} className="rounded-full border border-line px-2 py-0.5 text-muted">
            {tag}
          </span>
        ))}
      </div>
    </li>
  );
}
