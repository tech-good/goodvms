import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { definePage } from "@/access/define";
import { correct, eraseAsAdmin } from "@/actions/privacy";
import { volunteerActivity } from "@/data/participation";
import { getVolunteer } from "@/data/privacy";
import { getSettings } from "@/data/settings";
import { Checkbox, Form, Hidden } from "@/ui/form";
import { PageTitle, Section, TextLink } from "@/ui/page";
import { ProfileFields } from "@/ui/profile-fields";

const RECENT = 8;

// PRV-5: a volunteer's record, corrected by the team, beside what they've
// done and will do. PRV-6: erased by an admin.
export default definePage({ roles: ["admin", "staff"] }, async function Volunteer({ caller, params }) {
  const { id } = (await params) as { id: string };
  const person = await getVolunteer({ caller }, id);
  if (!person) notFound();
  const t = await getTranslations("Volunteers");
  const me = await getTranslations("Me");
  const c = await getTranslations("Common");
  const format = await getFormatter();
  const [settings, activity] = await Promise.all([getSettings({ caller }), volunteerActivity({ caller }, id)]);
  const hours = (m: number) => format.number(m / 60, { maximumFractionDigits: 1 });
  const day = (at: Date, timeZone: string) => format.dateTime(at, { timeZone, day: "numeric", month: "short", year: "numeric" });
  // Events and programme sessions, latest first.
  const recent = [
    ...activity.past.map((s) => ({ key: s.id, at: s.event.startsAt, timeZone: s.event.timeZone, title: s.event.title, href: `/team/events/${s.event.id}/roster`, status: me(`status.${s.status}`), minutes: s.status === "attended" ? s.minutes : null })),
    ...activity.sessions.map((s) => ({ key: s.id, at: s.startsAt, timeZone: s.timeZone, title: s.programme, href: null, status: t(`session.${s.status}`), minutes: s.status === "attended" ? s.minutes : null })),
  ]
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .slice(0, RECENT);
  const facts = [
    { label: t("totalHours"), value: hours(activity.totalMinutes) },
    { label: t("lastCame"), value: activity.lastCame ? format.relativeTime(activity.lastCame) : t("notYet") },
    { label: t("programmesCount"), value: String(activity.programmes.length) },
    { label: t("certificates"), value: String(activity.certificates) },
  ];
  return (
    <>
      <PageTitle lead={<span dir="ltr">{person.email}</span>}>{person.fullName}</PageTitle>
      <TextLink href="/team/volunteers">{t("title")}</TextLink>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {facts.map((f) => (
          <div key={f.label} className="rounded-lg border border-line bg-surface p-4">
            <dt className="text-sm text-muted">{f.label}</dt>
            <dd className="text-2xl font-semibold tabular-nums">{f.value}</dd>
          </div>
        ))}
      </dl>
      <div className="grid gap-6 lg:grid-cols-[3fr_2fr] lg:items-start">
        <Section title={t("correct")} id="correct">
          <Form action={correct} submit={c("save")} pendingLabel={c("working")}>
            <Hidden name="personId" value={person.id} />
            <ProfileFields fields={settings.profileFields} skillTags={settings.skillTags} person={person} forTeam />
          </Form>
        </Section>
        <div className="flex flex-col gap-6">
          <Section title={t("upcoming")} id="upcoming">
            {activity.upcoming.length ? (
              <ul className="flex flex-col gap-2">
                {activity.upcoming.map((s) => (
                  <li key={s.id} className="flex flex-col">
                    <Link href={`/team/events/${s.event.id}/roster`} className="font-medium text-accent underline-offset-2 hover:underline">
                      {s.event.title}
                    </Link>
                    <span className="text-sm text-muted">
                      {day(s.event.startsAt, s.event.timeZone)} · {s.role}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted">{t("noUpcoming")}</p>
            )}
          </Section>
          <Section title={t("recent")} id="recent">
            {recent.length ? (
              <ul className="flex flex-col gap-2">
                {recent.map((r) => (
                  <li key={r.key} className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <span className="flex flex-col">
                      {r.href ? (
                        <Link href={r.href} className="font-medium text-accent underline-offset-2 hover:underline">
                          {r.title}
                        </Link>
                      ) : (
                        <span className="font-medium">{r.title}</span>
                      )}
                      <span className="text-sm text-muted">{day(r.at, r.timeZone)}</span>
                    </span>
                    <span className="text-sm tabular-nums">
                      {r.status}
                      {r.minutes !== null ? ` · ${hours(r.minutes)} h` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted">{t("noRecent")}</p>
            )}
          </Section>
          {activity.programmes.length ? (
            <Section title={t("programmes")} id="programmes">
              <ul className="flex flex-col gap-2">
                {activity.programmes.map((p) => (
                  <li key={p.id}>
                    <TextLink href={`/team/programmes/${p.id}/members`}>{p.title}</TextLink>
                  </li>
                ))}
              </ul>
            </Section>
          ) : null}
          {caller.role === "admin" ? (
            <Section title={t("eraseTitle")} id="erase">
              <p className="text-muted">{t("eraseLead")}</p>
              <Form action={eraseAsAdmin} submit={t("eraseSubmit")} pendingLabel={c("working")} danger>
                <Hidden name="personId" value={person.id} />
                <Checkbox name="confirm" label={t("eraseConfirm")} />
              </Form>
            </Section>
          ) : null}
        </div>
      </div>
    </>
  );
});
