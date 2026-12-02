import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { getTranslations } from "next-intl/server";
import { definePublic } from "@/access/define";
import { listPortalEvents } from "@/data/events";
import { listPortalProgrammes } from "@/data/programmes-portal";
import { getSettings } from "@/data/settings";
import { brand, homePhotos } from "@/data/public";
import { EventCard } from "@/ui/event-card";
import { ProgrammeCard } from "@/ui/programme-card";
import { portalMetadata } from "@/ui/metadata";
import { isDemo } from "@/demo/mode";
import { TextLink } from "@/ui/page";
import { Slideshow, type Slide } from "@/ui/slideshow";

// PUB-1: the portal's home page, with the next public events, under a
// slideshow of the organisation's photos (BRD-5).
export async function generateMetadata(): Promise<Metadata> {
  const s = await getSettings({ caller: { kind: "anonymous" } });
  const t = await getTranslations("Home");
  const name = s.organisationName || t("title");
  // DEMO-4: the root layout's title template doesn't reach the home page, so it says "[DEMO]" itself.
  const title = s.portalTitle || name;
  return portalMetadata({ title: isDemo() ? `[DEMO] ${title}` : title, description: s.portalDescription || t("lead"), path: "/", siteName: name });
}

export default definePublic(async function Home({ caller, searchParams }) {
  const t = await getTranslations("Home");
  const { erased } = await searchParams;
  const { events } = await listPortalEvents({ caller });
  const { programmes } = await listPortalProgrammes({ caller });
  const { name, welcomeText } = await brand();
  const slides: Slide[] = (await homePhotos()).map(({ slot, alt, version }) =>
    version
      ? { src: `/brand/photos/${slot}?v=${version}`, small: `/brand/photos/${slot}?w=960&v=${version}`, alt: alt ?? "" }
      : { src: `/home/photo-${slot}-1920.webp`, small: `/home/photo-${slot}-960.webp`, alt: t(`photo${slot}`) },
  );
  const next = events.slice(0, 6);
  const steps = [1, 2, 3] as const;
  return (
    <>
      {erased ? (
        <p role="status" className="rounded-md bg-ok-soft px-3 py-2">
          {t("erased")}
        </p>
      ) : null}
      <Slideshow slides={slides}>
        {name ? <p className="w-fit rounded-full bg-accent px-3 py-1 text-sm font-semibold text-accent-ink">{name}</p> : null}
        <h1 className="text-4xl font-bold text-balance sm:text-5xl">{t("title")}</h1>
        <p className="max-w-prose text-lg whitespace-pre-line text-white/90">{welcomeText || t("lead")}</p>
        <div className="flex flex-wrap items-center gap-3">
          {caller.kind === "person" ? (
            <HeroLink href="/events" primary>
              {t("findEvent")}
            </HeroLink>
          ) : (
            <>
              <HeroLink href="/sign-up" primary>
                {t("signUp")}
              </HeroLink>
              <HeroLink href="/sign-in">{t("signIn")}</HeroLink>
            </>
          )}
        </div>
      </Slideshow>

      <section aria-labelledby="steps" className="flex flex-col gap-4">
        <h2 id="steps" className="text-2xl font-semibold">
          {t("steps")}
        </h2>
        <ol className="grid gap-4 sm:grid-cols-3">
          {steps.map((n) => (
            <li key={n} className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-5">
              <span aria-hidden="true" className="grid size-9 place-items-center rounded-full bg-accent font-semibold text-accent-ink">
                {n}
              </span>
              <h3 className="text-lg font-semibold">{t(`step${n}`)}</h3>
              <p className="text-muted">{t(`step${n}Text`)}</p>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="upcoming" className="flex flex-col gap-4">
        <h2 id="upcoming" className="text-2xl font-semibold">
          {t("upcoming")}
        </h2>
        {next.length ? (
          <ul className="grid gap-4 sm:grid-cols-2">
            {next.map((e) => (
              <EventCard key={e.id} event={e} />
            ))}
          </ul>
        ) : (
          <p className="text-muted">{t("none")}</p>
        )}
        {events.length ? <TextLink href="/events">{t("seeAll")}</TextLink> : null}
      </section>

      {programmes.length ? (
        <section aria-labelledby="regular" className="flex flex-col gap-4">
          <h2 id="regular" className="text-2xl font-semibold">
            {t("regular")}
          </h2>
          <ul className="grid gap-4 sm:grid-cols-2">
            {programmes.slice(0, 4).map((p) => (
              <ProgrammeCard key={p.id} programme={p} />
            ))}
          </ul>
          <TextLink href="/programmes">{t("seeAllProgrammes")}</TextLink>
        </section>
      ) : null}
    </>
  );
});

/** The hero's buttons: solid in the organisation's colour, or outlined in white over the photo. */
function HeroLink({ href, primary, children }: { href: string; primary?: boolean; children: ReactNode }) {
  return (
    <Link
      href={href}
      className={`inline-block rounded-md px-5 py-2.5 font-semibold ${primary ? "bg-accent text-accent-ink" : "border border-white/80 text-white hover:bg-white/15"}`}
    >
      {children}
    </Link>
  );
}
