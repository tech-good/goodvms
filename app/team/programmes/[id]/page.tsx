import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { definePage } from "@/access/define";
import {
  cancelProgrammeAction,
  changeSessionAction,
  saveProgramme,
  skipSession,
} from "@/actions/programmes";
import {
  getTeamProgramme,
  inputOf,
  listSessions,
  programmePath,
} from "@/data/programmes";
import { toLocal } from "@/domain/events";
import { addDays } from "@/domain/recurrence";
import { Checkbox, Field, Form, Hidden } from "@/ui/form";
import { PageTitle, Section, TextLink } from "@/ui/page";
import { FeedbackSection } from "@/ui/feedback-summary";
import { ListingPhotoEditor } from "@/ui/listing-photo";
import { ProgrammeForm } from "@/ui/programme-form";

const WEEKS = 8;

// PRG-1 to PRG-5: one programme, its next sessions, and cancelling it.
export default definePage(
  { roles: ["admin", "staff", "viewer"] },
  async function TeamProgramme({ caller, params, searchParams }) {
    const earlier = (await searchParams).when === "earlier";
    const { id } = (await params) as { id: string };
    const programme = /^[0-9a-f-]{36}$/.test(id)
      ? await getTeamProgramme({ caller }, id)
      : null;
    if (!programme) notFound();
    const t = await getTranslations("TeamProgrammes");
    const m = await getTranslations("ProgrammeMembers");
    const sh = await getTranslations("SessionSheet");
    const cert = await getTranslations("Certificates");
    const c = await getTranslations("Common");
    const format = await getFormatter();
    const canEdit = caller.role !== "viewer" && programme.status === "active";
    const today = toLocal(new Date(), programme.timeZone).date;
    const range = earlier
      ? { from: addDays(today, -WEEKS * 7), to: addDays(today, -1) }
      : { from: today, to: addDays(today, WEEKS * 7) };
    const listed = await listSessions({ caller }, programme.id, range);
    // Earlier sessions, latest first: the one to mark is usually the last.
    const sessions = earlier ? listed.reverse() : listed;
    const tab = (active: boolean) =>
      `rounded-md px-3 py-1 font-medium ${active ? "bg-accent text-accent-ink" : "underline underline-offset-2"}`;

    return (
      <>
        <PageTitle lead={`${programme.scheduleText} · ${programme.location}`}>
          {programme.title}
        </PageTitle>
        <div className="flex flex-wrap gap-4">
          <TextLink
            href={`/team/programmes/${programme.id}/members`}
          >{`${m("link")} (${programme.members})`}</TextLink>
          {caller.role !== "viewer" ? (
            <TextLink href={`/team/programmes/${programme.id}/certificates`}>
              {cert("link")}
            </TextLink>
          ) : null}
          <TextLink href={programmePath(programme)}>{t("viewPublic")}</TextLink>
          <TextLink href="/team/programmes">{t("title")}</TextLink>
        </div>
        {programme.status === "cancelled" ? (
          <p className="rounded-md bg-danger-soft px-3 py-2 font-medium text-danger">
            {t("cancelledNote")}
          </p>
        ) : null}
        {caller.role === "viewer" ? (
          <p className="text-muted">{t("readOnly")}</p>
        ) : null}

        <div className="grid gap-6 lg:grid-cols-2">
          <Section title={t("sessions")} id="sessions">
            <div className="flex flex-wrap gap-3">
              <Link
                href={`/team/programmes/${programme.id}`}
                className={tab(!earlier)}
                aria-current={!earlier ? "page" : undefined}
              >
                {t("upcomingSessions")}
              </Link>
              <Link
                href={`/team/programmes/${programme.id}?when=earlier`}
                className={tab(earlier)}
                aria-current={earlier ? "page" : undefined}
              >
                {t("earlierSessions")}
              </Link>
            </div>
            <p className="text-muted">
              {earlier
                ? t("earlierLead", { weeks: WEEKS })
                : canEdit
                  ? t("sessionsLead", { weeks: WEEKS })
                  : t("sessionsLeadReadOnly", { weeks: WEEKS })}
            </p>
            {sessions.length ? null : (
              <p className="font-medium">{t("noSessions")}</p>
            )}
            <ul className="flex flex-col">
              {sessions.map((s) => {
                const skipped = s.status === "cancelled";
                return (
                  <li
                    key={s.id}
                    className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line py-2.5 last:border-0"
                  >
                    {/* One line a session: when, what changed, then its sheet and the small actions. */}
                    <p className="me-auto flex flex-col">
                      <span
                        className={
                          skipped ? "text-muted line-through" : "font-medium"
                        }
                      >
                        {format.dateTime(s.startsAt, {
                          timeZone: programme.timeZone,
                          weekday: "short",
                          day: "numeric",
                          month: "short",
                        })}
                        , {s.local.startTime}–{s.local.endTime}
                        {s.location ? ` · ${s.place}` : ""}
                      </span>
                      {skipped || s.changed ? (
                        <span className="text-sm font-medium">
                          {skipped ? t("sessionSkipped") : t("sessionChanged")}
                        </span>
                      ) : null}
                    </p>
                    <TextLink
                      href={`/team/programmes/${programme.id}/sessions/${s.id}`}
                    >
                      {s.past ? sh("attendanceLink") : sh("link")}
                    </TextLink>
                    {canEdit && !s.past ? (
                      <>
                        <Form
                          action={skipSession}
                          submit={skipped ? t("restore") : t("skip")}
                          pendingLabel={c("working")}
                          danger={!skipped}
                          subtle
                        >
                          <Hidden name="programmeId" value={programme.id} />
                          <Hidden name="sessionId" value={s.id} />
                          <Hidden
                            name="cancelled"
                            value={skipped ? "false" : "true"}
                          />
                        </Form>
                        <details className="open:basis-full">
                          <summary className="cursor-pointer text-sm font-medium text-accent underline underline-offset-2">
                            {t("change")}
                          </summary>
                          <div className="pt-3">
                            <Form
                              action={changeSessionAction}
                              submit={t("changeSubmit")}
                              pendingLabel={c("working")}
                            >
                              <Hidden name="programmeId" value={programme.id} />
                              <Hidden name="sessionId" value={s.id} />
                              <div className="grid grid-cols-[repeat(auto-fit,minmax(10.5rem,1fr))] items-start gap-4">
                                <Field
                                  name="date"
                                  type="date"
                                  label={t("sessionDate")}
                                  defaultValue={s.local.date}
                                />
                                <Field
                                  name="startTime"
                                  type="time"
                                  label={t("fields.startTime")}
                                  defaultValue={s.local.startTime}
                                />
                                <Field
                                  name="endTime"
                                  type="time"
                                  label={t("fields.endTime")}
                                  defaultValue={s.local.endTime}
                                />
                              </div>
                              <Field
                                name="location"
                                label={t("fields.location")}
                                defaultValue={s.place}
                              />
                            </Form>
                          </div>
                        </details>
                      </>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </Section>

          <div className="flex flex-col gap-6">
            {canEdit ? (
              <Section title={t("details")} id="details">
                <p className="text-muted">{t("scheduleNote")}</p>
                <ProgrammeForm
                  action={saveProgramme}
                  submit={t("save")}
                  pendingLabel={c("working")}
                  timeZone={programme.timeZone}
                  programmeId={programme.id}
                  values={inputOf(programme)}
                />
              </Section>
            ) : null}
            {canEdit ? (
              <ListingPhotoEditor listing={{ programmeId: programme.id }} />
            ) : null}
            <FeedbackSection
              caller={caller}
              scope={{ programmeId: programme.id }}
            />
            {canEdit ? (
              <Section title={t("cancelTitle")} id="cancel">
                <p className="text-muted">{t("cancelLead")}</p>
                <Form
                  action={cancelProgrammeAction}
                  submit={t("cancelSubmit")}
                  pendingLabel={c("working")}
                  danger
                >
                  <Hidden name="programmeId" value={programme.id} />
                  <Checkbox name="confirm" label={t("cancelConfirm")} />
                </Form>
              </Section>
            ) : null}
          </div>
        </div>
      </>
    );
  },
);
