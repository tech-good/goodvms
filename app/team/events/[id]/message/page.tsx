import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { definePage } from "@/access/define";
import { sendEventMessage } from "@/actions/messaging";
import { getTeamEvent } from "@/data/events";
import { eventMessageAudience } from "@/data/messaging";
import { Field, Form, Hidden, TextArea } from "@/ui/form";
import { PageTitle, TextLink } from "@/ui/page";

// EML-4: a message to everyone with a place at an event.
export default definePage({ roles: ["admin", "staff"] }, async function MessageVolunteers({ caller, params }) {
  const { id } = (await params) as { id: string };
  const event = /^[0-9a-f-]{36}$/.test(id) ? await getTeamEvent({ caller }, id) : null;
  if (!event) notFound();
  const t = await getTranslations("Messages");
  const c = await getTranslations("Common");
  const recipients = await eventMessageAudience({ caller }, event.id);
  return (
    <div className="flex max-w-2xl flex-col gap-6">
      <PageTitle lead={t("eventLead", { event: event.title })}>{t("eventTitle")}</PageTitle>
      <TextLink href={`/team/events/${event.id}`}>{event.title}</TextLink>
      <Form action={sendEventMessage} submit={t("sendTo", { count: recipients })} pendingLabel={c("working")}>
        <Hidden name="eventId" value={event.id} />
        <Field name="subject" label={t("subject")} required />
        <TextArea name="body" label={t("body")} hint={t("bodyHint")} rows={8} />
      </Form>
    </div>
  );
});
