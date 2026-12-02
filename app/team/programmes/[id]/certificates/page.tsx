import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { definePage } from "@/access/define";
import { issueForProgramme } from "@/actions/certificates";
import { listCertificates } from "@/data/certificates";
import { getTeamProgramme } from "@/data/programmes";
import { toLocal } from "@/domain/events";
import { CertificateList, CertificateNotice } from "@/ui/certificate-list";
import { Field, Form, Hidden } from "@/ui/form";
import { PageTitle, Section, TextLink } from "@/ui/page";

const date = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);

// CRT-2, CRT-3: certificates for a programme's members, over dates staff choose.
export default definePage({ roles: ["admin", "staff"] }, async function ProgrammeCertificates({ caller, params, searchParams }) {
  const { id } = (await params) as { id: string };
  const programme = /^[0-9a-f-]{36}$/.test(id) ? await getTeamProgramme({ caller }, id) : null;
  if (!programme) notFound();
  const t = await getTranslations("Certificates");
  const c = await getTranslations("Common");
  const query = await searchParams;
  const list = await listCertificates({ caller }, { programmeId: programme.id });
  const today = toLocal(new Date(), programme.timeZone).date;
  return (
    <>
      <PageTitle lead={t("programmeLead", { programme: programme.title })}>{t("title")}</PageTitle>
      <div className="flex flex-wrap gap-4">
        <TextLink href={`/team/programmes/${programme.id}`}>{programme.title}</TextLink>
      </div>
      <CertificateNotice searchParams={query} />
      <Section title={t("createTitle")} id="create">
        <p className="text-muted">{t("createProgrammeLead")}</p>
        <Form action={issueForProgramme} submit={t("create")} pendingLabel={c("working")}>
          <Hidden name="programmeId" value={programme.id} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field name="from" type="date" label={t("from")} required defaultValue={date(query.from) ?? programme.startDate} />
            <Field name="to" type="date" label={t("to")} required defaultValue={date(query.to) ?? today} />
          </div>
        </Form>
      </Section>
      <CertificateList caller={caller} scope={{ programmeId: programme.id }} list={list} />
    </>
  );
});
