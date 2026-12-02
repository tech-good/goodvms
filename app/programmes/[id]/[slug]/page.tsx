import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { getCaller } from "@/access/caller";
import { definePublic } from "@/access/define";
import { joinProgrammeAction, leaveProgrammeAction, saveMyDays } from "@/actions/volunteer";
import { getPortalProgramme } from "@/data/programmes-portal";
import { appOrigin } from "@/access/cookies";
import { brand, organisationName } from "@/data/public";
import { slugify, summaryOf } from "@/domain/events";
import { weekdayOf, type Weekday } from "@/domain/recurrence";
import { Checkbox, Form, GroupError, Hidden } from "@/ui/form";
import { portalMetadata } from "@/ui/metadata";
import { MapLink } from "@/ui/map-link";
import { PageTitle, TextLink } from "@/ui/page";
import { ShareLinks } from "@/ui/share-links";
import { ListingPhoto, listingPhotoUrl } from "@/ui/listing-photo";

type Params = { params: Promise<{ id: string; slug: string }> };
const OUTCOMES = ["joined", "has-left", "already", "full", "ended", "not-found", "no-days", "team"] as const;

// PRG-4, PUB-3, PUB-8, PUB-12, PUB-15, SGN-6, PRG-7: a programme's public page.
export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { id } = await params;
  const programme = await getPortalProgramme({ caller: await getCaller() }, id);
  if (!programme) return {};
  return portalMetadata({
    title: programme.title,
    description: summaryOf(programme),
    path: programme.path,
    siteName: (await organisationName()) || programme.title,
    // PUB-13: volunteers-only programmes stay out of search engines.
    index: programme.visibility === "public" && !programme.ended,
    type: "article",
    image: await listingPhotoUrl({ programmeId: programme.id }),
  });
}

export default definePublic(async function ProgrammePage({ caller, params, searchParams }) {
  const { id, slug } = (await params) as { id: string; slug: string };
  const programme = await getPortalProgramme({ caller }, id);
  if (!programme) notFound();
  if (slug !== slugify(programme.title)) permanentRedirect(programme.path);

  const t = await getTranslations("PortalProgrammes");
  const tp = await getTranslations("TeamProgrammes");
  const c = await getTranslations("Common");
  const format = await getFormatter();
  const { join } = await searchParams;
  const outcome = OUTCOMES.find((o) => o === join);
  const canJoin = !programme.ended && !programme.full && !programme.mine;
  const { mapService } = await brand();
  const dayName = (d: Weekday) => tp(`weekdays.${d}`);
  const mineDays = programme.mine?.days ?? [];
  const forMe = (occurrence: string) => !programme.mine || !mineDays.length || mineDays.includes(weekdayOf(occurrence));

  const DayBoxes = ({ chosen }: { chosen: Weekday[] }) => (
    <fieldset className="flex flex-col gap-2">
      <legend className="font-medium">{programme.mine ? t("yourDays") : t("daysLead")}</legend>
      <p className="text-sm text-muted">{t("daysHint")}</p>
      <GroupError name="days" />
      <div className="flex flex-wrap gap-x-5 gap-y-2">
        {programme.days.map((d) => (
          <Checkbox key={d} name="days" value={d} label={dayName(d)} defaultChecked={!chosen.length || chosen.includes(d)} inGroup />
        ))}
      </div>
    </fieldset>
  );

  return (
    <article className="flex flex-col gap-8">
      <ListingPhoto listing={{ programmeId: programme.id }} />
      <PageTitle>{programme.title}</PageTitle>
      {outcome ? (
        <p role="status" className={`rounded-md px-3 py-2 ${outcome === "joined" || outcome === "has-left" ? "bg-ok-soft" : "bg-danger-soft text-danger"}`}>
          {t(`outcome.${outcome}`)}
        </p>
      ) : null}
      {programme.status === "cancelled" ? (
        <p className="rounded-md bg-danger-soft px-3 py-2 font-medium text-danger">{t("cancelled")}</p>
      ) : programme.ended ? (
        <p className="rounded-md border border-line px-3 py-2 font-medium">{t("ended")}</p>
      ) : null}
      <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[auto_1fr]">
        <dt className="font-semibold">{t("schedule")}</dt>
        <dd>{programme.scheduleText}</dd>
        <dt className="font-semibold">{t("where")}</dt>
        <dd>
          {programme.location} · <MapLink location={programme.location} service={mapService} />
        </dd>
        {programme.memberLimit ? (
          <>
            <dt className="font-semibold">{t("places")}</dt>
            <dd>{t("membersOf", { free: Math.max(0, programme.memberLimit - programme.members), limit: programme.memberLimit })}</dd>
          </>
        ) : null}
      </dl>
      <div className="max-w-prose whitespace-pre-line">{programme.description}</div>

      <section aria-labelledby="next" className="flex flex-col gap-3">
        <h2 id="next" className="text-2xl font-semibold">
          {t("next")}
        </h2>
        {programme.next.length ? (
          <ul className="flex flex-col gap-2">
            {programme.next.map((s) => (
              <li key={s.id} className={forMe(s.occurrence) ? "" : "text-muted"}>
                <time dateTime={s.startsAt.toISOString()}>
                  {format.dateTime(s.startsAt, { timeZone: programme.timeZone, weekday: "long", day: "numeric", month: "long" })}
                </time>
                {", "}
                <span className="tabular-nums">{format.dateTimeRange(s.startsAt, s.endsAt, { timeZone: programme.timeZone, hour: "numeric", minute: "2-digit" })}</span>
                {s.place !== programme.location ? ` · ${s.place}` : ""}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted">{t("noNext")}</p>
        )}
      </section>

      {programme.mine ? (
        <section aria-labelledby="membership" className="flex flex-col gap-4 rounded-lg border border-line bg-surface p-5">
          <h2 id="membership" className="text-xl font-semibold">
            {t("member")}
          </h2>
          {programme.days.length && mineDays.length ? <p>{t("memberDays", { days: mineDays.map(dayName).join(", ") })}</p> : null}
          {programme.days.length && !programme.ended ? (
            <Form action={saveMyDays} submit={t("saveDays")} pendingLabel={c("working")}>
              <Hidden name="programmeId" value={programme.id} />
              <DayBoxes chosen={mineDays} />
            </Form>
          ) : null}
          <Form action={leaveProgrammeAction} submit={t("leave")} pendingLabel={c("working")} danger subtle>
            <Hidden name="programmeId" value={programme.id} />
          </Form>
        </section>
      ) : canJoin ? (
        <section aria-labelledby="join" className="flex flex-col gap-4 rounded-lg border border-line bg-surface p-5">
          <h2 id="join" className="text-xl font-semibold">
            {t("join")}
          </h2>
          <p className="text-muted">{t("joinLead")}</p>
          <Form action={joinProgrammeAction} submit={t("join")} pendingLabel={c("working")}>
            <Hidden name="programmeId" value={programme.id} />
            {programme.days.length && caller.kind === "person" ? <DayBoxes chosen={[]} /> : null}
          </Form>
        </section>
      ) : programme.full && !programme.ended ? (
        <p className="font-medium">{t("full")}</p>
      ) : null}

      {programme.visibility === "public" && !programme.ended ? <ShareLinks url={appOrigin() + programme.path} title={programme.title} /> : null}
      <TextLink href="/programmes">{t("backToProgrammes")}</TextLink>
    </article>
  );
});
