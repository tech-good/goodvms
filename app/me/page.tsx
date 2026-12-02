import { redirect } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { definePage } from "@/access/define";
import { setEmailPreferences } from "@/actions/messaging";
import { cancelMyPlace } from "@/actions/participation";
import { getOwnEmailPreferences } from "@/data/messaging";
import { myCertificates } from "@/data/certificates";
import { formatDate, hoursOf } from "@/certificates/pdf";
import { saveProfile, signOut, signOutOtherDevices } from "@/actions/volunteer";
import { mySignups } from "@/data/participation";
import { myProgrammes } from "@/data/programmes-portal";
import { getSettings } from "@/data/settings";
import { missingRequired } from "@/data/profile";
import { getOwnProfile, noticeToReview } from "@/data/volunteers";
import { EventWhen } from "@/ui/event-card";
import { Form, Hidden, Select } from "@/ui/form";
import { PageTitle, Section, TextLink } from "@/ui/page";
import { ProfileFields } from "@/ui/profile-fields";

// VOL-7: a volunteer's own profile. PRV-1: a new notice is reviewed first.
export default definePage({ roles: ["volunteer"] }, async function Me({ caller, searchParams }) {
  const { cancelled } = await searchParams;
  if (await noticeToReview({ caller })) redirect("/me/notice");
  const t = await getTranslations("Me");
  const c = await getTranslations("Common");
  const person = await getOwnProfile({ caller });
  const settings = await getSettings({ caller });
  const format = await getFormatter();
  const mine = await mySignups({ caller });
  const programmes = await myProgrammes({ caller });
  const wants = await getOwnEmailPreferences({ caller });
  const certificates = await myCertificates({ caller });
  const hours = (minutes: number) => format.number(minutes / 60, { maximumFractionDigits: 1 });
  // VOL-14: fields that became required since they signed up.
  const missing = missingRequired(settings.profileFields, person);
  const fieldNames = await getTranslations("FieldNames");
  return (
    <>
      <PageTitle lead={t("lead")}>{t("title")}</PageTitle>
      {missing.length ? (
        <p role="status" className="rounded-md border border-accent bg-surface px-3 py-2">
          {t("incomplete", { fields: format.list(missing.map((m) => fieldNames(m)), { type: "conjunction" }) })}{" "}
          <TextLink href="#profile">{t("incompleteLink")}</TextLink>
        </p>
      ) : null}
      <div className="grid gap-6 md:grid-cols-2">
        <Section title={t("signups")} id="signups">
          {cancelled ? (
            <p role="status" className="rounded-md bg-ok-soft px-3 py-2">
              {t("cancelled")}
            </p>
          ) : null}
          {mine.upcoming.length ? (
            <ul className="flex flex-col gap-4">
              {mine.upcoming.map((s) => (
                <li key={s.id} className="flex flex-col gap-1 border-b border-line pb-4 last:border-0">
                  <TextLink href={s.event.path}>{s.event.title}</TextLink>
                  <span className="text-sm">
                    <EventWhen startsAt={s.event.startsAt} endsAt={s.event.endsAt} timeZone={s.event.timeZone} />
                  </span>
                  <span className="text-sm text-muted">
                    {s.role} · {s.event.location}
                  </span>
                  {s.canCancel ? (
                    <Form action={cancelMyPlace} submit={t("cancel")} pendingLabel={c("working")}>
                      <Hidden name="signupId" value={s.id} />
                    </Form>
                  ) : (
                    <span className="text-sm text-muted">{t("tooLate")}</span>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p>
              {t("noSignups")} <TextLink href="/events">{t("findEvents")}</TextLink>
            </p>
          )}
          <p className="text-sm text-muted">{t("cutoff", { hours: mine.cutoffHours })}</p>
        </Section>
        <Section title={t("programmes")} id="programmes">
          {programmes.length ? (
            <ul className="flex flex-col gap-4">
              {programmes.map((p) => (
                <li key={p.id} className="flex flex-col gap-1 border-b border-line pb-4 last:border-0">
                  <TextLink href={p.path}>{p.title}</TextLink>
                  <span className="text-sm">{p.scheduleText}</span>
                  {p.next ? (
                    <span className="text-sm">
                      {t("nextSession")}: <EventWhen startsAt={p.next.startsAt} endsAt={p.next.endsAt} timeZone={settings.timeZone} />
                      {` · ${p.next.place}`}
                    </span>
                  ) : (
                    <span className="text-sm text-muted">{t("noNextSession")}</span>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p>
              {t("noProgrammes")} <TextLink href="/programmes">{t("findProgrammes")}</TextLink>
            </p>
          )}
        </Section>
        <Section title={t("hours")} id="hours">
          <p className="text-2xl font-semibold tabular-nums">{t("totalHours", { hours: hours(mine.totalMinutes) })}</p>
          <h3 className="font-semibold">{t("history")}</h3>
          {mine.sessions.length ? (
            <ul className="flex flex-col gap-2">
              {mine.sessions.map((s) => (
                <li key={s.id} className="flex flex-wrap justify-between gap-x-4">
                  <span>
                    {s.programme} · {format.dateTime(s.startsAt, { timeZone: s.timeZone, dateStyle: "medium" })}
                  </span>
                  <span className="text-muted tabular-nums">
                    {t(`sessionStatus.${s.status}`)}
                    {s.status === "attended" && s.minutes !== null ? ` · ${hours(s.minutes)} h` : ""}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
          {mine.past.length ? (
            <ul className="flex flex-col gap-2">
              {mine.past.map((s) => (
                <li key={s.id} className="flex flex-wrap justify-between gap-x-4">
                  <span>
                    {s.event.title} · {format.dateTime(s.event.startsAt, { timeZone: s.event.timeZone, dateStyle: "medium" })}
                  </span>
                  <span className="text-muted tabular-nums">
                    {t(`status.${s.status}`)}
                    {s.status === "attended" && s.minutes !== null ? ` · ${hours(s.minutes)} h` : ""}
                  </span>
                </li>
              ))}
            </ul>
          ) : mine.sessions.length ? null : (
            <p className="text-muted">{t("noHistory")}</p>
          )}
        </Section>
      </div>
      <div className="grid gap-6 md:grid-cols-[2fr_1fr]">
        <Section title={t("certificates")} id="certificates">
          {certificates.length ? (
            <>
              <p className="text-sm text-muted">{t("certificatesLead")}</p>
              <ul className="flex flex-col gap-3">
                {certificates.map((x) => (
                  <li key={x.id} className="flex flex-col gap-1 border-b border-line pb-3 last:border-0">
                    <span className="font-medium">{x.activity}</span>
                    <span className="text-sm text-muted">
                      {x.from === x.to ? formatDate(x.from) : `${formatDate(x.from)} – ${formatDate(x.to)}`} · {t("hoursValue", { hours: hoursOf(x.minutes) })}
                    </span>
                    {x.valid ? (
                      <a href={`/me/certificates/${x.id}`} download className="font-medium text-accent underline underline-offset-2">
                        {t("certificateDownload")}
                      </a>
                    ) : (
                      <span className="text-sm text-muted">{t("certificateRevoked")}</span>
                    )}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="text-sm text-muted">{t("noCertificates")}</p>
          )}
        </Section>
        <Section title={t("details")} id="profile">
          <p>
            <span className="font-medium">{t("email")}:</span> <span dir="ltr">{person.email}</span>
            <br />
            <span className="text-sm text-muted">{t("emailFixed")}</span>
          </p>
          <Form action={saveProfile} submit={c("save")} pendingLabel={c("working")}>
            <ProfileFields fields={settings.profileFields} skillTags={settings.skillTags} person={person} />
          </Form>
        </Section>
        <div className="flex flex-col gap-6">
          <Section title={t("emailPrefs")} id="email-preferences">
            <p className="text-sm text-muted">{t("announcementsLead")}</p>
            <Form action={setEmailPreferences} submit={c("save")} pendingLabel={c("working")}>
              <Select
                name="receive"
                label={t("announcements")}
                defaultValue={wants.announcements ? "yes" : "no"}
                options={[
                  { value: "yes", label: t("receive") },
                  { value: "no", label: t("dontReceive") },
                ]}
              />
              <Select
                name="thanks"
                label={t("thankYous")}
                defaultValue={wants.thankYous ? "yes" : "no"}
                options={[
                  { value: "yes", label: t("thanksReceive") },
                  { value: "no", label: t("thanksDont") },
                ]}
              />
            </Form>
          </Section>
          <Section title={t("yourData")} id="your-data">
            <p className="text-sm text-muted">{t("yourDataLead")}</p>
            <a href="/me/data" download className="font-medium text-accent underline underline-offset-2">
              {t("download")}
            </a>
            <TextLink href="/me/erase">{t("erase")}</TextLink>
          </Section>
          <Section title={c("signOut")} id="sign-out">
            <Form action={signOut} submit={c("signOut")} pendingLabel={c("working")} />
            <Form action={signOutOtherDevices} submit={t("signOutEverywhere")} pendingLabel={c("working")} subtle />
          </Section>
        </div>
      </div>
    </>
  );
});
