import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { definePage } from "@/access/define";
import {
  addVolunteer,
  adjust,
  mark,
  markRest,
  removeVolunteer,
} from "@/actions/participation";
import { getRoster } from "@/data/participation";
import { Field, Form, Hidden, Select } from "@/ui/form";
import { PageTitle, Section, TextLink } from "@/ui/page";
import { RosterControls, type RosterLabels } from "@/ui/roster-entry";
import { CheckInPanel } from "@/ui/checkin-panel";

// SGN-5, STF-3, HRS-1, HRS-2: who's coming, by role, and their attendance.
export default definePage(
  { roles: ["admin", "staff", "viewer"] },
  async function RosterPage({ caller, params, searchParams }) {
    const { id } = (await params) as { id: string };
    const roster = await getRoster({ caller }, id);
    if (!roster) notFound();
    const t = await getTranslations("Roster");
    const me = await getTranslations("Me");
    const c = await getTranslations("Common");
    const f = await getTranslations("Fields");
    const format = await getFormatter();
    const manage = caller.role !== "viewer";
    const { event } = roster;
    const labels: RosterLabels = {
      mark: {
        "signed-up": t("mark.signed-up"),
        attended: t("mark.attended"),
        "no-show": t("mark.no-show"),
        "late-cancellation": t("mark.late-cancellation"),
      },
      markSubmit: t("markSubmit"),
      attendance: t("attendance"),
      adjust: t("adjust"),
      minutes: t("minutes"),
      reason: t("reason"),
      adjustSubmit: t("adjustSubmit"),
      remove: t("remove"),
      working: c("working"),
    };
    const unmarked = roster.roles.reduce(
      (n, r) => n + r.entries.filter((e) => e.status === "signed-up").length,
      0,
    );
    const hours = (m: number) =>
      format.number(m / 60, { maximumFractionDigits: 1 });

    return (
      <>
        <PageTitle
          lead={`${format.dateTime(event.startsAt, { timeZone: event.timeZone, dateStyle: "full", timeStyle: "short" })}`}
        >
          {t("title")}: {event.title}
        </PageTitle>
        <div className="flex flex-wrap gap-4">
          <TextLink href={`/team/events/${event.id}`}>{event.title}</TextLink>
        </div>
        <p className="text-muted">
          {manage
            ? event.started
              ? t("leadStarted")
              : t("lead")
            : t("namesOnly")}
        </p>
        {event.status === "scheduled" ? (
          <CheckInPanel
            caller={caller}
            target={{ eventId: event.id }}
            back={`/team/events/${event.id}/roster`}
            endsAt={event.endsAt}
            timeZone={event.timeZone}
            stopped={(await searchParams).checkin === "stopped"}
          />
        ) : null}

        {manage && event.started && unmarked ? (
          <Section title={t("markRestTitle")} id="mark-rest">
            <p className="text-muted">
              {t("markRestLead", { count: unmarked })}
            </p>
            <div>
              <Form
                action={markRest}
                submit={t("markRest", { count: unmarked })}
                pendingLabel={c("working")}
              >
                <Hidden name="eventId" value={event.id} />
              </Form>
            </div>
          </Section>
        ) : null}

        {roster.roles.map((role) => (
          <Section
            key={role.id}
            title={`${role.name} · ${role.entries.length} / ${role.capacity}`}
            id={`role-${role.id}`}
          >
            {role.entries.length ? (
              <ul className="flex flex-col gap-4">
                {role.entries.map((e) => (
                  <li
                    key={e.signupId}
                    className="grid gap-3 border-b border-line pb-4 last:border-0 md:grid-cols-[3fr_2fr]"
                  >
                    <div className="flex flex-col gap-1">
                      <span className="font-semibold">{e.name}</span>
                      <span className="text-sm">
                        {me(`status.${e.status}`)}
                        {e.status === "attended" && e.minutes !== null
                          ? ` · ${hours(e.minutes)} h`
                          : ""}
                        {e.adjustmentReason ? ` · ${e.adjustmentReason}` : ""}
                      </span>
                      {e.email ? (
                        <span className="text-sm" dir="ltr">
                          {e.email}
                          {e.phone ? ` · ${e.phone}` : ""}
                        </span>
                      ) : null}
                      {e.emergencyContacts?.length ? (
                        <span className="text-sm">
                          {t("emergency", {
                            contacts: e.emergencyContacts
                              .map((x) => `${x.name} ${x.phone}`)
                              .join("; "),
                          })}
                        </span>
                      ) : null}
                      {e.healthNotes ? (
                        <span className="text-sm font-medium">
                          {t("health", { notes: e.healthNotes })}
                        </span>
                      ) : null}
                    </div>
                    {manage ? (
                      <RosterControls
                        // Redrawn when the status changes, so the select shows what was saved.
                        key={`${e.signupId}-${e.status}-${e.minutes}`}
                        eventId={event.id}
                        signupId={e.signupId}
                        status={e.status}
                        minutes={e.minutes}
                        started={event.started}
                        labels={labels}
                        actions={{ mark, adjust, remove: removeVolunteer }}
                      />
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted">{t("empty")}</p>
            )}
          </Section>
        ))}

        {manage && event.status === "scheduled" && roster.roles.length ? (
          <Section title={event.started ? t("addPast") : t("add")} id="add">
            <p className="text-muted">{event.started ? t("addPastLead") : t("addLead")}</p>
            <Form
              action={addVolunteer}
              submit={t("addSubmit")}
              pendingLabel={c("working")}
            >
              <Hidden name="eventId" value={event.id} />
              <Select
                name="roleId"
                label={t("role")}
                options={roster.roles.map((r) => ({
                  value: r.id,
                  label: r.name,
                }))}
              />
              <Field
                name="email"
                type="email"
                label={f("email")}
                inputMode="email"
                dir="ltr"
                required
              />
            </Form>
          </Section>
        ) : null}
      </>
    );
  },
);
