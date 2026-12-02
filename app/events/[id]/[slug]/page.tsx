import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getCaller } from "@/access/caller";
import { definePublic } from "@/access/define";
import { takeRole } from "@/actions/volunteer";
import { getPortalEvent } from "@/data/events";
import { appOrigin } from "@/access/cookies";
import { brand, organisationName } from "@/data/public";
import { eventPath, slugify, summaryOf } from "@/domain/events";
import { EventWhen } from "@/ui/event-card";
import { Form, Hidden } from "@/ui/form";
import { portalMetadata } from "@/ui/metadata";
import { MapLink } from "@/ui/map-link";
import { PageTitle, TextLink } from "@/ui/page";
import { ShareLinks } from "@/ui/share-links";
import { ListingPhoto, listingPhotoUrl } from "@/ui/listing-photo";

type Params = { params: Promise<{ id: string; slug: string }> };
const OUTCOMES = ["signed-up", "full", "already", "closed", "not-found", "team"] as const;

// EVT-3, PUB-3, PUB-8, PUB-12, PUB-15: an event's public page.
export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { id } = await params;
  const event = await getPortalEvent({ caller: await getCaller() }, id);
  if (!event) return {};
  return portalMetadata({
    title: event.title,
    description: summaryOf(event),
    path: eventPath(event),
    siteName: (await organisationName()) || event.title,
    // PUB-13: volunteers-only events stay out of search engines.
    index: event.visibility === "public",
    type: "article",
    image: await listingPhotoUrl({ eventId: event.id }),
  });
}

export default definePublic(async function EventPage({ caller, params, searchParams }) {
  const { id, slug } = (await params) as { id: string; slug: string };
  const event = await getPortalEvent({ caller }, id);
  if (!event) notFound();
  if (slug !== slugify(event.title)) permanentRedirect(eventPath(event));

  const t = await getTranslations("Portal");
  const c = await getTranslations("Common");
  const { signup } = await searchParams;
  const outcome = OUTCOMES.find((o) => o === signup);
  const open = event.status === "scheduled" && event.startsAt > new Date();
  const myRole = event.roles.find((r) => r.id === event.myRoleId);
  const { mapService } = await brand();

  return (
    <article className="flex flex-col gap-8">
      <ListingPhoto listing={{ eventId: event.id }} />
      <PageTitle>{event.title}</PageTitle>
      {outcome ? (
        <p role="status" className={`rounded-md px-3 py-2 ${outcome === "signed-up" ? "bg-ok-soft" : "bg-danger-soft text-danger"}`}>
          {t(`outcome.${outcome}`)}
        </p>
      ) : null}
      {event.status === "cancelled" ? (
        <p className="rounded-md bg-danger-soft px-3 py-2 font-medium text-danger">{t("cancelled")}</p>
      ) : event.ended ? (
        <p className="rounded-md border border-line px-3 py-2 font-medium">{t("ended")}</p>
      ) : null}
      <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[auto_1fr]">
        <dt className="font-semibold">{t("when")}</dt>
        <dd>
          <EventWhen startsAt={event.startsAt} endsAt={event.endsAt} timeZone={event.timeZone} />
        </dd>
        <dt className="font-semibold">{t("where")}</dt>
        <dd>
          {event.location} · <MapLink location={event.location} service={mapService} />
        </dd>
      </dl>
      <div className="max-w-prose whitespace-pre-line">{event.description}</div>
      {event.roles.length ? (
        <section aria-labelledby="roles" className="flex flex-col gap-4">
          <h2 id="roles" className="text-2xl font-semibold">
            {t("roles")}
          </h2>
          {myRole ? <p className="rounded-md bg-ok-soft px-3 py-2 font-medium">{t("signedUpAs", { role: myRole.name })}</p> : null}
          <ul className="grid gap-4 sm:grid-cols-2">
            {event.roles.map((role) => (
              <li key={role.id} className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-5">
                <h3 className="text-lg font-semibold">{role.name}</h3>
                {role.description ? <p className="whitespace-pre-line">{role.description}</p> : null}
                {role.skills.length ? <p className="text-sm text-muted">{t("needs", { skills: role.skills.join(", ") })}</p> : null}
                <p className="font-medium">{role.free ? t("placesOf", { free: role.free, capacity: role.capacity }) : t("full")}</p>
                {open && role.free > 0 && !myRole ? (
                  <Form action={takeRole} submit={t("signUp")} pendingLabel={c("working")}>
                    <Hidden name="roleId" value={role.id} />
                  </Form>
                ) : null}
              </li>
            ))}
          </ul>
          {!open && event.status === "scheduled" && !event.ended ? <p className="text-muted">{t("signUpClosed")}</p> : null}
        </section>
      ) : null}
      {event.visibility === "public" && !event.ended && event.status === "scheduled" ? <ShareLinks url={appOrigin() + eventPath(event)} title={event.title} /> : null}
      <TextLink href="/events">{t("backToEvents")}</TextLink>
    </article>
  );
});
