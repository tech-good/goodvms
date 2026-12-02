import { getTranslations } from "next-intl/server";
import type { FormState } from "@/access/define";
import { OPTIONAL_FIELDS, type Settings } from "@/data/settings";
import { Field, Form, Select } from "./form";

/** BRD-1, BRD-4, PRV-3, SESS-1, VOL-4: the organisation's settings. */
export async function SettingsForm({ settings, action }: { settings: Settings; action: (state: FormState, data: FormData) => Promise<FormState> }) {
  const t = await getTranslations("Settings");
  const f = await getTranslations("Fields");
  const c = await getTranslations("Common");
  const options = [
    { value: "off", label: t("fieldOff") },
    { value: "optional", label: t("fieldOptional") },
    { value: "required", label: t("fieldRequired") },
  ];
  return (
    <Form action={action} submit={t("submit")} pendingLabel={c("working")}>
      <fieldset className="flex flex-col gap-4">
        <legend className="mb-2 text-lg font-semibold">{t("organisation")}</legend>
        <Field name="organisationName" label={t("organisationName")} defaultValue={settings.organisationName} />
        <Select
          name="timeZone"
          label={t("timeZone")}
          defaultValue={settings.timeZone}
          options={Intl.supportedValuesOf("timeZone").concat("UTC").filter((z, i, all) => all.indexOf(z) === i).map((z) => ({ value: z, label: z.replace(/_/g, " ") }))}
        />
      </fieldset>
      <fieldset className="flex flex-col gap-4">
        <legend className="mb-2 text-lg font-semibold">{t("portal")}</legend>
        <Field name="portalTitle" label={t("portalTitle")} hint={t("portalTitleHint")} defaultValue={settings.portalTitle} />
        <Field name="portalDescription" label={t("portalDescription")} hint={t("portalDescriptionHint")} defaultValue={settings.portalDescription} />
      </fieldset>
      <fieldset className="flex flex-col gap-4">
        <legend className="mb-2 text-lg font-semibold">{t("privacy")}</legend>
        <Field name="guardianConsentAge" type="number" inputMode="numeric" label={t("guardianAge")} hint={t("guardianAgeHint")} defaultValue={String(settings.guardianConsentAge)} />
      </fieldset>
      <fieldset className="flex flex-col gap-4">
        <legend className="mb-2 text-lg font-semibold">{t("fields")}</legend>
        <p className="text-muted">{t("fieldsLead")}</p>
        <div className="grid gap-4 sm:grid-cols-2">
          {OPTIONAL_FIELDS.map((field) => (
            <Select key={field} name={`field_${field}`} label={f(field)} options={options} defaultValue={settings.profileFields[field]} />
          ))}
        </div>
        <Field name="skillTags" label={t("skillTags")} hint={t("skillTagsHint")} defaultValue={settings.skillTags.join(", ")} />
      </fieldset>
      <fieldset className="flex flex-col gap-4">
        <legend className="mb-2 text-lg font-semibold">{t("cancellationTitle")}</legend>
        <Field name="cancellationCutoffHours" type="number" inputMode="numeric" label={t("cutoff")} hint={t("cutoffHint")} defaultValue={String(settings.cancellationCutoffHours)} />
        <Field name="reminderHours" type="number" inputMode="numeric" label={t("reminderHours")} hint={t("reminderHoursHint")} defaultValue={String(settings.reminderHours)} />
      </fieldset>
      <fieldset className="flex flex-col gap-4">
        <legend className="mb-2 text-lg font-semibold">{t("retentionTitle")}</legend>
        <Field name="retentionMonths" type="number" inputMode="numeric" label={t("retention")} hint={t("retentionHint")} defaultValue={String(settings.retentionMonths)} />
        <Field name="auditRetentionMonths" type="number" inputMode="numeric" label={t("auditRetention")} hint={t("auditRetentionHint")} defaultValue={String(settings.auditRetentionMonths)} />
      </fieldset>
      <fieldset className="flex flex-col gap-4">
        <legend className="mb-2 text-lg font-semibold">{t("sessionsTitle")}</legend>
        <Field name="sessionIdleMinutes" type="number" inputMode="numeric" label={t("idle")} hint={t("idleHint")} defaultValue={String(settings.sessionIdleMinutes)} />
        <Field name="sessionMaxHours" type="number" inputMode="numeric" label={t("maxHours")} hint={t("maxHoursHint")} defaultValue={String(settings.sessionMaxHours)} />
      </fieldset>
    </Form>
  );
}
