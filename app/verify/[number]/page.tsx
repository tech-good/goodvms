import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { definePublic } from "@/access/define";
import { formatDate, hoursOf } from "@/certificates/pdf";
import { verifyCertificate } from "@/data/certificates";
import { Narrow, PageTitle } from "@/ui/page";

export const metadata: Metadata = { robots: { index: false, follow: false } };

// CRT-7, CRT-8: the page a certificate's QR code opens, only while admins
// have it on. A revoked or unknown certificate shows "not valid", nothing more.
/** A tick or a cross, so the answer shows before the words are read; the heading says it in words. */
function Badge({ ok }: { ok: boolean }) {
  return (
    <span aria-hidden="true" className={`grid size-14 place-items-center rounded-full text-3xl font-bold ${ok ? "bg-ok-soft text-accent" : "bg-danger-soft text-danger"}`}>
      {ok ? "✓" : "✕"}
    </span>
  );
}

export default definePublic(async function Verify({ params }) {
  const { number } = (await params) as { number: string };
  const result = await verifyCertificate({}, number.toUpperCase());
  if (result.state === "off") notFound();
  const t = await getTranslations("Verify");
  if (result.state === "not-valid") {
    return (
      <Narrow>
        <Badge ok={false} />
        <PageTitle lead={t("notValidLead")}>{t("notValid")}</PageTitle>
        <p className="font-mono text-sm break-all text-muted">{number.toUpperCase()}</p>
        <p>{t("notValidHelp")}</p>
      </Narrow>
    );
  }
  const hours = hoursOf(result.minutes);
  return (
    <Narrow>
      <Badge ok />
      <PageTitle lead={t("validLead", { organisation: result.organisation })}>{t("valid")}</PageTitle>
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2">
        <dt className="font-medium">{t("number")}</dt>
        <dd className="font-mono text-sm break-all">{number.toUpperCase()}</dd>
        <dt className="font-medium">{t("name")}</dt>
        <dd>{result.name}</dd>
        <dt className="font-medium">{t(result.kind === "event" ? "event" : "programme")}</dt>
        <dd>{result.activity}</dd>
        <dt className="font-medium">{t("dates")}</dt>
        <dd>{result.from === result.to ? formatDate(result.from) : t("range", { from: formatDate(result.from), to: formatDate(result.to) })}</dd>
        <dt className="font-medium">{t("hours")}</dt>
        <dd>{result.sessions ? t("hoursSessions", { hours, sessions: result.sessions }) : t("hoursOnly", { hours })}</dd>
      </dl>
    </Narrow>
  );
});
