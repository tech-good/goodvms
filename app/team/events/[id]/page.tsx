import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { definePage } from "@/access/define";
import { addRoleAction, cancelEventAction, deleteRole, saveEvent, saveRole } from "@/actions/events";
import { getTeamEvent } from "@/data/events";
import { getSettings } from "@/data/settings";
import { eventPath } from "@/domain/events";
import { EventForm } from "@/ui/event-form";
import { Checkbox, Form, Hidden } from "@/ui/form";
import { PageTitle, Section, TextLink } from "@/ui/page";
import { FeedbackSection } from "@/ui/feedback-summary";
import { ListingPhotoEditor } from "@/ui/listing-photo";
import { AddRole, RoleEditor, type RoleLabels } from "@/ui/role-editor";

// EVT-1, EVT-2, EVT-4: one event, its roles, and cancelling it.
export default definePage({ roles: ["admin", "staff", "viewer"] }, async function TeamEvent({ caller, params }) {
  const { id } = (await params) as { id: string };
  const event = /^[0-9a-f-]{36}$/.test(id) ? await getTeamEvent({ caller }, id) : null;
  if (!event) notFound();
  const t = await getTranslations("TeamEvents");
  const c = await getTranslations("Common");
  const r = await getTranslations("Roster");
  const m = await getTranslations("Messages");
  const cert = await getTranslations("Certificates");
  const format = await getFormatter();
  const { skillTags } = await getSettings({ caller });
  const canEdit = caller.role !== "viewer" && event.status === "scheduled";
  const now = Date.now();
  const started = event.startsAt.getTime() <= now;
  const ended = event.endsAt.getTime() <= now;
  const labels: RoleLabels = {
    name: t("roleFields.name"),
    description: t("roleFields.description"),
    capacity: t("roleFields.capacity"),
    skills: t("roleFields.skills"),
    save: t("saveRole"),
    remove: t("removeRole"),
    working: c("working"),
  };

  return (
    <>
      <PageTitle
        lead={`${format.dateTime(event.startsAt, { timeZone: event.timeZone, dateStyle: "full", timeStyle: "short" })} · ${event.location}`}
      >
        {event.title}
      </PageTitle>
      <div className="flex flex-wrap gap-4">
        <TextLink href={`/team/events/${event.id}/roster`}>{r("link")}</TextLink>
        {caller.role !== "viewer" ? <TextLink href={`/team/events/${event.id}/message`}>{m("link")}</TextLink> : null}
        {caller.role !== "viewer" ? <TextLink href={`/team/events/${event.id}/certificates`}>{cert("link")}</TextLink> : null}
        <TextLink href={eventPath(event)}>{t("viewPublic")}</TextLink>
        <TextLink href="/team/events">{t("title")}</TextLink>
      </div>
      {event.status === "cancelled" ? <p className="rounded-md bg-danger-soft px-3 py-2 font-medium text-danger">{t("cancelledNote")}</p> : null}
      {caller.role === "viewer" ? <p className="text-muted">{t("readOnly")}</p> : null}

      <div className="grid gap-6 lg:grid-cols-2">
        <Section title={t("roles")} id="roles">
          <p className="text-muted">{t("rolesLead")}</p>
          {event.roles.length ? null : <p className="font-medium">{t("noRoles")}</p>}
          <ul className="flex flex-col gap-6">
            {event.roles.map((role) => (
              <li key={role.id} className="flex flex-col gap-2 border-b border-line pb-6 last:border-0">
                <p className="text-sm font-medium tabular-nums">{t("taken", { taken: role.taken, capacity: role.capacity })}</p>
                {canEdit ? (
                  <RoleEditor eventId={event.id} role={role} skillTags={skillTags} labels={labels} save={saveRole} remove={deleteRole} />
                ) : (
                  <p>
                    <span className="font-semibold">{role.name}</span>
                    {role.description ? ` · ${role.description}` : ""}
                  </p>
                )}
              </li>
            ))}
          </ul>
          {canEdit ? (
            <>
              <h3 className="text-lg font-semibold">{t("addRole")}</h3>
              <AddRole eventId={event.id} skillTags={skillTags} labels={labels} add={addRoleAction} submit={t("addRole")} />
            </>
          ) : null}
        </Section>

        <div className="flex flex-col gap-6">
          {canEdit ? (
            <Section title={t("details")} id="details">
              <EventForm action={saveEvent} submit={t("save")} timeZone={event.timeZone} event={event} />
            </Section>
          ) : null}
          {canEdit ? <ListingPhotoEditor listing={{ eventId: event.id }} /> : null}
          {/* Ratings come after the event, so the card waits for it to start. */}
          {started ? <FeedbackSection caller={caller} scope={{ eventId: event.id }} /> : null}
          {canEdit && !ended ? (
            <Section title={t("cancelTitle")} id="cancel">
              <p className="text-muted">{t("cancelLead")}</p>
              <Form action={cancelEventAction} submit={t("cancelSubmit")} pendingLabel={c("working")} danger>
                <Hidden name="eventId" value={event.id} />
                <Checkbox name="confirm" label={t("cancelConfirm")} />
              </Form>
            </Section>
          ) : null}
        </div>
      </div>
    </>
  );
});
