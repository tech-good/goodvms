import { getTranslations } from "next-intl/server";
import { definePage } from "@/access/define";
import { makeRecoveryCodes, startAuthenticatorReset, updatePassword } from "@/actions/account";
import { signOutOtherDevices } from "@/actions/volunteer";
import { getOwnTeamAccount, recoveryCodesLeft } from "@/data/team";
import { RecoveryCodesForm } from "@/ui/recovery-codes-form";
import { Field, Form } from "@/ui/form";
import { PageTitle, Section } from "@/ui/page";

// AUTH-7, AUTH-8, SESS-6: a team member's own security settings.
export default definePage({ roles: ["admin", "staff", "viewer"] }, async function Account({ caller }) {
  const t = await getTranslations("Account");
  const f = await getTranslations("Fields");
  const c = await getTranslations("Common");
  const e = await getTranslations("Enrol");
  const me = await getOwnTeamAccount({ caller });
  const left = await recoveryCodesLeft({ caller });
  return (
    <>
      <PageTitle lead={<span dir="ltr">{me.email}</span>}>{t("title")}</PageTitle>
      <div className="grid gap-6 md:grid-cols-2">
        <Section title={t("password")} id="password">
          <Form action={updatePassword} submit={t("passwordSubmit")} pendingLabel={c("working")}>
            <input type="email" name="username" value={me.email} autoComplete="username" readOnly hidden />
            <Field name="currentPassword" type="password" label={f("currentPassword")} autoComplete="current-password" required />
            <Field name="newPassword" type="password" label={f("newPassword")} hint={f("passwordHint")} autoComplete="new-password" required />
          </Form>
        </Section>
        <Section title={t("authenticator")} id="authenticator">
          <p className="text-muted">{t("authenticatorLead")}</p>
          <Form action={startAuthenticatorReset} submit={t("authenticatorSubmit")} pendingLabel={c("working")} />
        </Section>
        <Section title={t("recovery")} id="recovery">
          <RecoveryCodesForm
            action={makeRecoveryCodes}
            labels={{ lead: t("recoveryLead", { count: left }), submit: t("recoverySubmit"), working: c("working"), codesTitle: e("codesTitle"), codesLead: e("codesLead"), codesDone: c("continue") }}
          />
        </Section>
        <Section title={t("sessions")} id="sessions">
          <Form action={signOutOtherDevices} submit={t("signOutElsewhere")} pendingLabel={c("working")} subtle />
        </Section>
      </div>
    </>
  );
});
