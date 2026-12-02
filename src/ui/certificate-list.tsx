import { getFormatter, getTranslations } from "next-intl/server";
import type { PersonCaller } from "@/access/define";
import { prepareExport } from "@/actions/privacy";
import { revoke, sendAll } from "@/actions/certificates";
import { hoursOf } from "@/certificates/pdf";
import type { CertificateView, Scope } from "@/data/certificates";
import { ExportForm } from "./export-form";
import { Checkbox, Form, Hidden } from "./form";
import { Section } from "./page";

/** What the last change did, from the page's address (each change redirects back with it). */
export async function CertificateNotice({ searchParams }: { searchParams: Record<string, string | string[] | undefined> }) {
  const t = await getTranslations("Certificates");
  const done = searchParams.done;
  const n = Number(searchParams.n ?? 0);
  if (done !== "issued" && done !== "sent" && done !== "revoked") return null;
  return (
    <p role="status" className="rounded-md bg-ok-soft px-3 py-2">
      {done === "revoked" ? t("revoked") : t(done, { n })}
    </p>
  );
}

/** CRT-3, CRT-6, CRT-8, CRT-9: the certificates for an event or programme, to send, download and revoke. */
export async function CertificateList({ caller, scope, list }: { caller: PersonCaller; scope: Scope; list: CertificateView[] }) {
  const t = await getTranslations("Certificates");
  const c = await getTranslations("Common");
  const format = await getFormatter();
  const unsent = list.filter((x) => !x.sentAt && !x.revokedAt).length;
  const valid = list.filter((x) => !x.revokedAt).length;
  const hidden = "eventId" in scope ? <Hidden name="eventId" value={scope.eventId} /> : <Hidden name="programmeId" value={scope.programmeId} />;
  const batch = "eventId" in scope ? `/team/certificates/batch?event=${scope.eventId}` : `/team/certificates/batch?programme=${scope.programmeId}`;
  return (
    <>
      <Section title={t("listTitle")} id="certificates">
        {list.length ? (
          <>
            <p className="text-muted">{unsent ? t("unsentLead", { n: unsent }) : t("allSent")}</p>
            {unsent ? (
              <Form action={sendAll} submit={t("send", { n: unsent })} pendingLabel={c("working")}>
                {hidden}
              </Form>
            ) : null}
            <div className="overflow-x-auto rounded-lg border border-line bg-surface">
              <table className="data-table w-full border-collapse">
                <thead>
                  <tr className="border-b border-line">
                    {[t("name"), t("hours"), t("status"), t("actions")].map((h) => (
                      <th key={h} scope="col" className="p-3 text-start font-semibold">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {list.map((x) => (
                    <tr key={x.id} className="border-b border-line align-top last:border-0">
                      <td className="p-3 font-medium">{x.name}</td>
                      <td className="p-3 tabular-nums">
                        {format.number(hoursOf(x.minutes))}
                        {x.sessions ? <span className="text-sm text-muted"> · {t("sessions", { n: x.sessions })}</span> : null}
                      </td>
                      <td className="p-3">
                        {x.revokedAt ? (
                          <span className="font-medium text-danger">{t("statusRevoked")}</span>
                        ) : x.sentAt ? (
                          t("statusSent", { date: format.dateTime(x.sentAt, { dateStyle: "medium" }) })
                        ) : (
                          t("statusNotSent")
                        )}
                      </td>
                      <td className="flex flex-col gap-2 p-3">
                        <a href={`/team/certificates/${x.id}`} download className="font-medium text-accent underline underline-offset-2">
                          {t("download")}
                        </a>
                        {x.revokedAt ? null : (
                          <details>
                            <summary className="cursor-pointer text-sm text-danger">{t("revoke")}</summary>
                            <div className="mt-2">
                              <Form action={revoke} submit={t("revokeSubmit")} pendingLabel={c("working")} danger subtle>
                                <Hidden name="certificateId" value={x.id} />
                                <Checkbox name="confirm" label={t("revokeConfirm", { name: x.name })} />
                              </Form>
                            </div>
                          </details>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <p className="text-muted">{t("none")}</p>
        )}
      </Section>
      {caller.role === "admin" && valid ? (
        <Section title={t("batchTitle")} id="batch">
          <p className="text-muted">{t("batchLead")}</p>
          <ExportForm action={prepareExport} href={batch} labels={{ prepare: t("batchPrepare"), ready: t("batchReady"), download: t("batchDownload"), working: c("working") }} />
        </Section>
      ) : null}
    </>
  );
}
