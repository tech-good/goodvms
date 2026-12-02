import { getFormatter, getTranslations } from "next-intl/server";
import { definePage } from "@/access/define";
import { backupStatus } from "@/data/backups";
import { listTeamEvents } from "@/data/events";
import { openFollowUpCount } from "@/data/followup";
import { listTeamProgrammes } from "@/data/programmes";
import { setupProgress, type SetupStep } from "@/data/setup";
import { PageTitle, Section, TextLink } from "@/ui/page";

// OPS-1: what's left after first-run setup, in the order that makes sense.
// The list goes once everything is done.
const STEPS: {
  key: SetupStep;
  href: string;
  label:
    "stepNotice" | "stepFields" | "stepBranding" | "stepInvite" | "stepEvent";
}[] = [
  { key: "notice", href: "/team/settings#notice", label: "stepNotice" },
  { key: "fields", href: "/team/settings#settings", label: "stepFields" },
  { key: "branding", href: "/team/settings#branding", label: "stepBranding" },
  { key: "team", href: "/team/members", label: "stepInvite" },
  { key: "event", href: "/team/events/new", label: "stepEvent" },
];

export default definePage(
  { roles: ["admin", "staff", "viewer"] },
  async function TeamHome({ caller }) {
    const t = await getTranslations("Team");
    const progress =
      caller.role === "admin" ? await setupProgress({ caller }) : null;
    const backups =
      caller.role === "admin" ? await backupStatus({ caller }) : null;
    const format = await getFormatter();
    const [{ events }, { programmes }, followUps] = await Promise.all([
      listTeamEvents({ caller }),
      listTeamProgrammes({ caller }),
      caller.role === "viewer"
        ? Promise.resolve(null)
        : openFollowUpCount({ caller }),
    ]);
    // What's next for the team: events and each programme's next session, soonest first.
    const coming = [
      ...events
        .filter((e) => e.status === "scheduled")
        .map((e) => ({
          key: e.id,
          at: e.startsAt,
          timeZone: e.timeZone,
          title: e.title,
          href: `/team/events/${e.id}/roster`,
          detail: t("placesTaken", {
            taken: e.roles.reduce((n, r) => n + r.taken, 0),
            capacity: e.roles.reduce((n, r) => n + r.capacity, 0),
          }),
        })),
      ...programmes.flatMap((p) =>
        p.nextSession
          ? [
              {
                key: p.nextSession.id,
                at: p.nextSession.startsAt,
                timeZone: p.timeZone,
                title: p.title,
                href: `/team/programmes/${p.id}/sessions/${p.nextSession.id}`,
                detail: t("memberCount", { count: p.members }),
              },
            ]
          : [],
      ),
    ]
      .sort((a, b) => a.at.getTime() - b.at.getTime())
      .slice(0, 6);
    return (
      <>
        <PageTitle lead={t("welcome", { role: caller.role })}>
          {t("title")}
        </PageTitle>
        {progress && !STEPS.every((step) => progress[step.key]) ? (
          <Section title={t("firstSteps")} id="first-steps">
            <p className="text-muted">
              {t("stepsDone", {
                done: STEPS.filter((step) => progress[step.key]).length,
                total: STEPS.length,
              })}
            </p>
            <ol className="flex flex-col gap-3">
              {STEPS.map((step, i) => {
                const done = progress[step.key];
                return (
                  <li key={step.key} className="flex items-start gap-3">
                    <span
                      aria-hidden="true"
                      className={`grid size-7 shrink-0 place-items-center rounded-full text-sm font-semibold ${done ? "bg-accent text-accent-ink" : "border border-line text-muted"}`}
                    >
                      {done ? "✓" : i + 1}
                    </span>
                    <span className={`pt-0.5 ${done ? "text-muted" : ""}`}>
                      <TextLink href={step.href}>{t(step.label)}</TextLink>
                      {done ? (
                        <span className="sr-only"> {t("stepDone")}</span>
                      ) : null}
                    </span>
                  </li>
                );
              })}
            </ol>
          </Section>
        ) : null}
        <div className="grid gap-6 md:grid-cols-3 md:items-start">
          <div className="md:col-span-2">
            <Section title={t("comingUp")} id="coming-up">
              {coming.length ? (
                <ul className="flex flex-col divide-y divide-line">
                  {coming.map((c) => (
                    <li
                      key={c.key}
                      className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3 first:pt-0 last:pb-0"
                    >
                      <span className="flex flex-col">
                        <TextLink href={c.href}>{c.title}</TextLink>
                        <span className="text-sm text-muted tabular-nums">
                          {format.dateTime(c.at, {
                            timeZone: c.timeZone,
                            weekday: "short",
                            day: "numeric",
                            month: "short",
                            hour: "numeric",
                            minute: "2-digit",
                          })}
                        </span>
                      </span>
                      <span className="text-sm tabular-nums">{c.detail}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-muted">{t("nothingComing")}</p>
              )}
              <p className="flex flex-wrap gap-4 text-sm">
                <TextLink href="/team/events">{t("allEvents")}</TextLink>
                <TextLink href="/team/programmes">
                  {t("allProgrammes")}
                </TextLink>
              </p>
            </Section>
          </div>
          <div className="flex flex-col gap-6">
            {followUps !== null ? (
              <Section title={t("followUp")} id="follow-up">
                <p>
                  {followUps
                    ? t("toFollowUp", { count: followUps })
                    : t("noneToFollowUp")}
                </p>
                {followUps ? (
                  <TextLink href="/team/follow-up">
                    {t("openFollowUp")}
                  </TextLink>
                ) : null}
              </Section>
            ) : null}
            {backups ? (
              <Section title={t("backups")} id="backups">
                {backups.lastAttemptFailed ? (
                  <p className="font-medium text-danger">{t("backupFailed")}</p>
                ) : null}
                <p>
                  {backups.lastBackup
                    ? t("lastBackup", {
                        when: format.relativeTime(backups.lastBackup.at),
                      })
                    : t("noBackup")}
                </p>
                {backups.lastRestore ? (
                  <p className="text-muted">
                    {t("lastRestore", {
                      when: format.relativeTime(backups.lastRestore.at),
                      file: backups.lastRestore.file,
                    })}
                  </p>
                ) : null}
              </Section>
            ) : null}
          </div>
        </div>
      </>
    );
  },
);
