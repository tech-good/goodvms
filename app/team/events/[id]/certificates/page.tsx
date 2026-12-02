import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { definePage } from "@/access/define";
import { issueForEvent } from "@/actions/certificates";
import { listCertificates } from "@/data/certificates";
import { getTeamEvent } from "@/data/events";
import { CertificateList, CertificateNotice } from "@/ui/certificate-list";
import { Form, Hidden } from "@/ui/form";
import { PageTitle, Section, TextLink } from "@/ui/page";

// CRT-1, CRT-3: certificates for the volunteers marked attended at an event.
export default definePage({ roles: ["admin", "staff"] }, async function EventCertificates({ caller, params, searchParams }) {
  const { id } = (await params) as { id: string };
  const event = /^[0-9a-f-]{36}$/.test(id) ? await getTeamEvent({ caller }, id) : null;
  if (!event) notFound();
  const t = await getTranslations("Certificates");
  const c = await getTranslations("Common");
  const list = await listCertificates({ caller }, { eventId: event.id });
  return (
    <>
      <PageTitle lead={t("eventLead", { event: event.title })}>{t("title")}</PageTitle>
      <div className="flex flex-wrap gap-4">
        <TextLink href={`/team/events/${event.id}`}>{event.title}</TextLink>
        <TextLink href={`/team/events/${event.id}/roster`}>{t("roster")}</TextLink>
      </div>
      <CertificateNotice searchParams={await searchParams} />
      <Section title={t("createTitle")} id="create">
        <p className="text-muted">{t("createEventLead")}</p>
        <Form action={issueForEvent} submit={t("create")} pendingLabel={c("working")}>
          <Hidden name="eventId" value={event.id} />
        </Form>
      </Section>
      <CertificateList caller={caller} scope={{ eventId: event.id }} list={list} />
    </>
  );
});
