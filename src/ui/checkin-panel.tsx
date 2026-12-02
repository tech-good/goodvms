import { getFormatter, getTranslations } from "next-intl/server";
import { appOrigin } from "@/access/cookies";
import { startCheckInAction, stopCheckInAction } from "@/actions/checkin";
import { currentDisplay, type Target } from "@/data/checkin";
import type { PersonCaller } from "@/access/define";
import { Checkbox, Form, Hidden } from "./form";
import { Section } from "./page";

/**
 * CHK-1, CHK-2: on a roster or session sheet, staff start QR check-in, open
 * its display here or on another device, and stop it. Optional every time.
 */
export async function CheckInPanel({ caller, target, back, endsAt, timeZone, stopped }: { caller: PersonCaller; target: Target; back: string; endsAt: Date; timeZone: string; stopped: boolean }) {
  if (caller.role === "viewer" || endsAt <= new Date()) return null;
  const t = await getTranslations("CheckIn");
  const c = await getTranslations("Common");
  const format = await getFormatter();
  const display = await currentDisplay({ caller }, target);
  const open = display ? display.validFrom <= new Date() : false;
  const time = (d: Date) => format.dateTime(d, { timeZone, timeStyle: "short" });
  return (
    <Section title={t("panelTitle")} id="check-in">
      {stopped ? (
        <p role="status" className="rounded-md bg-ok-soft px-3 py-2">
          {t("stopped")}
        </p>
      ) : null}
      {display ? (
        <>
          <p>{!open ? t("opensAt", { from: time(display.validFrom), until: time(display.validUntil) }) : t("openUntil", { until: time(display.validUntil) })}</p>
          <p>
            <a href={`/check-in/display/${display.id}`} target="_blank" rel="noopener" className="font-medium text-accent underline underline-offset-2">
              {t("openDisplay")}
            </a>
          </p>
          <p className="text-sm text-muted">{t("otherDevice")}</p>
          <p className="break-all rounded-md border border-line bg-paper px-3 py-2 font-mono text-sm" dir="ltr">
            {`${appOrigin()}/check-in/display/${display.id}`}
          </p>
          {/* Before it opens, stopping it means not opening it at all. */}
          <Form action={stopCheckInAction} submit={open ? t("stop") : t("cancel")} pendingLabel={c("working")} danger subtle>
            <Hidden name="displayId" value={display.id} />
            <Hidden name="back" value={back} />
            <Checkbox name="confirm" label={open ? t("stopConfirm") : t("cancelConfirm")} />
          </Form>
        </>
      ) : (
        <>
          <p className="text-muted">{t("panelLead")}</p>
          <Form action={startCheckInAction} submit={t("start")} pendingLabel={c("working")}>
            {"eventId" in target ? <Hidden name="eventId" value={target.eventId} /> : <Hidden name="sessionId" value={target.sessionId} />}
          </Form>
        </>
      )}
    </Section>
  );
}
