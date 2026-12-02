import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { appOrigin } from "@/access/cookies";
import { definePublic } from "@/access/define";
import { displayView } from "@/data/checkin";
import { brand } from "@/data/public";
import { qrPath } from "@/domain/qr";
import { CheckInDisplay, type DisplayState } from "@/ui/checkin-display";

export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };

// CHK-2: the check-in display. Its random address is what lets it be
// opened; it shows only the organisation, the event or programme and its
// date, the QR code and the short code, over the whole screen. Never its
// own address: a photo of that would let anyone check in from anywhere.
export default definePublic(async function Display({ params }) {
  const { displayId } = (await params) as { displayId: string };
  const view = await displayView({}, displayId);
  if (view.state === "unknown") notFound();
  const t = await getTranslations("CheckIn");
  const format = await getFormatter();
  const org = await brand();
  const url = view.state === "live" ? `${appOrigin()}/check-in/${displayId}/${view.token}` : "";
  const initial: DisplayState = view.state === "live" ? { state: "live", ...qrPath(url), short: view.short, url, nextIn: view.changesAt - Date.now() } : { state: view.state };
  const when = "startsAt" in view ? format.dateTime(view.startsAt, { timeZone: view.timeZone, dateStyle: "full" }) : null;
  const early = view.state === "early" ? t("displayEarly", { time: format.dateTime(view.opensAt, { timeZone: view.timeZone, timeStyle: "short" }) }) : t("displayEarlyNoTime");
  return (
    // Focusable, so keyboard users can scroll it on a small screen.
    <div tabIndex={0} role="region" aria-label={t("panelTitle")} className="fixed inset-0 z-50 flex flex-col items-center gap-6 overflow-auto bg-paper px-4 py-8 text-ink">
      <div className="flex items-center gap-4">
        {org.logoVersion ? (
          // eslint-disable-next-line @next/next/no-img-element -- the organisation's logo, served by /brand/logo
          <img src={`/brand/logo?v=${org.logoVersion}`} alt="" className="h-14 w-auto max-w-48 object-contain" />
        ) : null}
        <span className="text-2xl font-semibold">{org.name}</span>
      </div>
      <div className="text-center">
        <h1 className="text-3xl font-bold text-accent sm:text-4xl">{view.title}</h1>
        {when ? <p className="text-lg text-muted">{when}</p> : null}
      </div>
      <CheckInDisplay
        displayId={displayId}
        initial={initial}
        labels={{
          lead: t("displayLead"),
          qr: t("qrLabel"),
          typeCode: t("displayType", { address: `${appOrigin().replace(/^https?:\/\//, "")}/check-in` }),
          ended: t("displayEnded"),
          stopped: t("displayStopped"),
          early,
          earlyHint: t("displayEarlyHint"),
          reconnecting: t("reconnecting"),
        }}
      />
    </div>
  );
});
