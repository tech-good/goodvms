import { getTranslations } from "next-intl/server";
import type { FormState } from "@/access/define";
import type { TeamEvent } from "@/data/events";
import { Field, Form, Hidden, Select, TextArea } from "./form";

/** EVT-1: an event's details, for creating and editing. */
export async function EventForm({
  action,
  submit,
  timeZone,
  event,
}: {
  action: (state: FormState, data: FormData) => Promise<FormState>;
  submit: string;
  timeZone: string;
  event?: TeamEvent;
}) {
  const t = await getTranslations("TeamEvents");
  const c = await getTranslations("Common");
  return (
    <Form action={action} submit={submit} pendingLabel={c("working")}>
      {event ? <Hidden name="eventId" value={event.id} /> : null}
      <Field name="title" label={t("fields.title")} required defaultValue={event?.title} />
      <TextArea name="description" label={t("fields.description")} rows={6} defaultValue={event?.description} />
      {/* Wraps rather than clipping the date and times when the form is in a narrow column. */}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(10.5rem,1fr))] items-start gap-4">
        <Field name="date" type="date" label={t("fields.date")} required defaultValue={event?.local.date} />
        <Field name="startTime" type="time" label={t("fields.startTime")} required defaultValue={event?.local.startTime} />
        <Field name="endTime" type="time" label={t("fields.endTime")} required defaultValue={event?.local.endTime} />
        <p className="col-span-full -mt-2 text-sm text-muted">{t("fields.timeHint", { timeZone })}</p>
      </div>
      <Field name="location" label={t("fields.location")} hint={t("fields.locationHint")} required defaultValue={event?.location} />
      <Field name="tags" label={t("fields.tags")} hint={t("fields.tagsHint")} defaultValue={event?.tags.join(", ")} />
      <Select
        name="visibility"
        label={t("fields.visibility")}
        defaultValue={event?.visibility ?? "public"}
        options={[
          { value: "public", label: t("visibility.public") },
          { value: "volunteers", label: t("visibility.volunteers") },
        ]}
      />
      <Select
        name="thankYous"
        label={t("fields.thankYous")}
        hint={t("fields.thankYousHint")}
        defaultValue={event && !event.thankYous ? "off" : "send"}
        options={[
          { value: "send", label: t("thankYous.send") },
          { value: "off", label: t("thankYous.off") },
        ]}
      />
      <TextArea name="summary" label={t("fields.summary")} hint={t("fields.summaryHint")} rows={2} defaultValue={event?.summary ?? ""} />
    </Form>
  );
}
