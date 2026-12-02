"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { defineFormAction, defineUploadAction, UserError, type FormState } from "@/access/define";
import { appOrigin } from "@/access/cookies";
import {
  certificateSettingsInput,
  issueEventCertificates,
  issueProgrammeCertificates,
  rangeInput,
  removeSignature,
  revokeCertificate,
  sendCertificates,
  setSignature,
  updateCertificateSettings,
  type Scope,
} from "@/data/certificates";

// CRT-1 to CRT-10. Staff create, send and revoke certificates; admins
// choose the design and signatory. Each change goes back to the page with
// what happened in its address, so the notice survives the page's refresh.

const issuers = ["admin", "staff"] as const;
const id = z.uuid();
const pageOf = (scope: Scope) => ("eventId" in scope ? `/team/events/${scope.eventId}/certificates` : `/team/programmes/${scope.programmeId}/certificates`);
const scopeInput = z.union([z.object({ eventId: id }), z.object({ programmeId: id })]);

export const issueForEvent = defineFormAction({ roles: issuers, input: z.object({ eventId: id }) }, async ({ eventId }, caller) => {
  const outcome = await issueEventCertificates({ caller }, eventId);
  if (outcome === "not-found") throw new UserError((await getTranslations("Certificates"))("notFound"));
  redirect(`${pageOf({ eventId })}?done=issued&n=${outcome.issued}`);
});

export const issueForProgramme = defineFormAction({ roles: issuers, input: rangeInput.and(z.object({ programmeId: id })) }, async (input, caller) => {
  const outcome = await issueProgrammeCertificates({ caller }, input.programmeId, input);
  if (outcome === "not-found") throw new UserError((await getTranslations("Certificates"))("notFound"));
  redirect(`${pageOf(input)}?done=issued&n=${outcome.issued}&from=${input.from}&to=${input.to}`);
});

export const sendAll = defineFormAction({ roles: issuers, input: scopeInput }, async (scope, caller) => {
  const n = await sendCertificates({ caller }, scope, appOrigin());
  redirect(`${pageOf(scope)}?done=sent&n=${n}`);
});

export const revoke = defineFormAction(
  { roles: issuers, input: z.object({ certificateId: id, confirm: z.literal("on", { error: "Tick the box to confirm." }) }) },
  async ({ certificateId }, caller) => {
    const scope = await revokeCertificate({ caller }, certificateId);
    if (!scope) throw new UserError((await getTranslations("Certificates"))("notFound"));
    redirect(`${pageOf(scope)}?done=revoked`);
  },
);

export const saveCertificateSettings = defineFormAction({ roles: ["admin"], input: certificateSettingsInput }, async (input, caller): Promise<FormState> => {
  await updateCertificateSettings({ caller }, input);
  revalidatePath("/team/settings");
  return { ok: true, data: { notice: (await getTranslations("Certificates"))("settingsSaved") } };
});

export const uploadSignature = defineUploadAction({ roles: ["admin"], field: "signature" }, async (file, caller): Promise<FormState> => {
  const t = await getTranslations("Certificates");
  const problem = await setSignature({ caller }, new Uint8Array(await file.arrayBuffer()));
  if (problem) return { errors: { signature: t(`signatureProblem.${problem}`) } };
  revalidatePath("/team/settings");
  return { ok: true, data: { notice: t("signatureSaved") } };
});

export const deleteSignature = defineFormAction({ roles: ["admin"], input: z.object({}) }, async (_input, caller) => {
  await removeSignature({ caller });
  revalidatePath("/team/settings");
  return { ok: true, data: { notice: (await getTranslations("Certificates"))("signatureRemoved") } };
});
