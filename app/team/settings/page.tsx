import { getFormatter, getTranslations } from "next-intl/server";
import { definePage } from "@/access/define";
import { deleteLogo, deletePhoto, saveBranding, uploadLogo, uploadPhoto } from "@/actions/branding";
import { deleteSignature, saveCertificateSettings, uploadSignature } from "@/actions/certificates";
import { DESIGNS } from "@/certificates/pdf";
import { hasSignature } from "@/data/certificates";
import { publishPrivacyNotice, saveSettings } from "@/actions/team-admin";
import { brand, homePhotos } from "@/data/public";
import { LogoForm } from "@/ui/branding-form";
import { currentNotice, getSettings } from "@/data/settings";
import { SOCIAL_NETWORKS } from "@/data/schema";
import { Field, Form, Select, TextArea } from "@/ui/form";
import { PageTitle, Section } from "@/ui/page";
import { SettingsForm } from "@/ui/settings-form";

// Admins: the organisation's settings and its privacy notice (PRV-1).
export default definePage({ roles: ["admin"] }, async function SettingsPage({ caller }) {
  const t = await getTranslations("Settings");
  const c = await getTranslations("Common");
  const format = await getFormatter();
  const settings = await getSettings({ caller });
  const notice = await currentNotice({ caller });
  const b = await getTranslations("Branding");
  const f = await getTranslations("Footer");
  const org = await brand();
  const photos = await homePhotos();
  const h = await getTranslations("Home");
  const cert = await getTranslations("Certificates");
  const signature = await hasSignature({ caller });
  return (
    <>
      <PageTitle>{t("title")}</PageTitle>
      <div className="grid gap-6 lg:grid-cols-2">
        <Section title={t("title")} id="settings">
          <SettingsForm settings={settings} action={saveSettings} />
        </Section>
        <Section title={b("title")} id="branding">
          <p className="text-muted">{b("lead")}</p>
          <Form action={saveBranding} submit={b("save")} pendingLabel={c("working")}>
            <TextArea name="welcomeText" label={b("welcomeText")} hint={b("welcomeTextHint")} rows={3} defaultValue={org.welcomeText} />
            <TextArea name="footerContact" label={b("footerContact")} hint={b("footerContactHint")} rows={2} defaultValue={org.footerContact} />
            <Field name="accentColour" label={b("accentColour")} hint={b("accentColourHint")} defaultValue={org.accentColour} dir="ltr" />
            <Select
              name="mapService"
              label={b("mapService")}
              hint={b("mapServiceHint")}
              defaultValue={org.mapService}
              options={(["openstreetmap", "google", "apple"] as const).map((m) => ({ value: m, label: b(`mapServices.${m}`) }))}
            />
            <fieldset className="flex flex-col gap-4">
              <legend className="font-medium">{b("social")}</legend>
              <p className="text-sm text-muted">{b("socialHint")}</p>
              {SOCIAL_NETWORKS.map((n) => (
                <Field key={n} name={`social_${n}`} type="url" label={f(`networks.${n}`)} defaultValue={org.socialLinks[n] ?? ""} dir="ltr" inputMode="url" />
              ))}
            </fieldset>
          </Form>
          {org.logoVersion ? (
            <div className="flex flex-wrap items-center gap-4">
              {/* eslint-disable-next-line @next/next/no-img-element -- the uploaded logo */}
              <img src={`/brand/logo?v=${org.logoVersion}`} alt={b("current")} className="h-16 w-auto max-w-48 rounded-md border border-line bg-white object-contain p-1" />
              <Form action={deleteLogo} submit={b("logoRemove")} pendingLabel={c("working")} danger subtle />
            </div>
          ) : null}
          <LogoForm upload={uploadLogo} labels={{ logo: b("logo"), hint: b("logoHint"), submit: b("logoUpload"), working: c("working") }} />
        </Section>
        <div className="lg:col-span-2">
          <Section title={b("photos")} id="photos">
            <p className="max-w-prose text-muted">{b("photosLead")}</p>
            <ul className="grid gap-6 md:grid-cols-3">
              {photos.map(({ slot, alt, version }) => (
                <li key={slot} className="flex flex-col gap-3">
                  <h3 className="font-semibold">
                    {b("photoN", { n: slot })} <span className="font-normal text-muted">· {version ? b("photoYours") : b("photoDefault")}</span>
                  </h3>
                  {/* eslint-disable-next-line @next/next/no-img-element -- bundled or re-encoded photos */}
                  <img
                    src={version ? `/brand/photos/${slot}?w=960&v=${version}` : `/home/photo-${slot}-960.webp`}
                    alt={alt ?? h(`photo${slot}`)}
                    className="aspect-video w-full rounded-md border border-line object-cover"
                  />
                  <Form action={uploadPhoto} submit={b("photoUpload", { n: slot })} pendingLabel={c("working")}>
                    <input type="hidden" name="slot" value={slot} />
                    <Field name="photo" type="file" label={b("photo", { n: slot })} hint={b("photoHint")} />
                    <Field name="alt" label={b("alt", { n: slot })} hint={b("altHint")} defaultValue={alt ?? ""} />
                  </Form>
                  {/* Always rendered, so its notice survives the refresh that follows (see AGENTS.md). */}
                  <Form action={deletePhoto} submit={b("photoRemove")} pendingLabel={c("working")} danger subtle hideSubmit={!version}>
                    <input type="hidden" name="slot" value={slot} />
                  </Form>
                </li>
              ))}
            </ul>
          </Section>
        </div>
        <Section title={cert("settingsTitle")} id="certificates">
          <p className="text-muted">{cert("settingsLead")}</p>
          <Form action={saveCertificateSettings} submit={cert("save")} pendingLabel={c("working")}>
            <Select
              name="design"
              label={cert("design")}
              defaultValue={settings.certificateDesign}
              options={DESIGNS.map((d) => ({ value: d, label: cert(`designs.${d}`) }))}
            />
            <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
              {DESIGNS.map((d) => (
                <li key={d}>
                  <a href={`/team/settings/certificate-preview?design=${d}`} target="_blank" rel="noopener" className="text-accent underline underline-offset-2">
                    {cert("preview", { design: cert(`designNames.${d}`) })}
                  </a>
                </li>
              ))}
            </ul>
            <Field name="signatoryName" label={cert("signatoryName")} defaultValue={settings.signatoryName} />
            <Field name="signatoryTitle" label={cert("signatoryTitle")} hint={cert("signatoryHint")} defaultValue={settings.signatoryTitle} />
            <Select
              name="verification"
              label={cert("verification")}
              hint={cert("verificationHint")}
              defaultValue={settings.certificateVerification ? "on" : "off"}
              options={[
                { value: "off", label: cert("verificationOff") },
                { value: "on", label: cert("verificationOn") },
              ]}
            />
          </Form>
          {signature ? <p className="font-medium">{cert("signatureCurrent")}</p> : null}
          <Form action={uploadSignature} submit={cert("signatureUpload")} pendingLabel={c("working")}>
            <Field name="signature" type="file" label={cert("signature")} hint={cert("signatureHint")} />
          </Form>
          {/* Always rendered, so its notice survives the refresh that follows (see AGENTS.md). */}
          <Form action={deleteSignature} submit={cert("signatureRemove")} pendingLabel={c("working")} danger subtle hideSubmit={!signature} />
        </Section>
        <Section title={t("notice")} id="notice">
          <p className="text-muted">{t("noticeLead")}</p>
          <p className="font-medium">
            {notice ? t("noticeCurrent", { version: notice.version, date: format.dateTime(notice.publishedAt, { dateStyle: "medium" }) }) : t("noticeNone")}
          </p>
          <Form action={publishPrivacyNotice} submit={t("noticeSubmit")} pendingLabel={c("working")}>
            <TextArea name="text" label={t("noticeText")} hint={t("noticeHint")} rows={14} defaultValue={notice?.text} />
          </Form>
        </Section>
      </div>
    </>
  );
});
