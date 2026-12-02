import { getTranslations } from "next-intl/server";
import { definePage } from "@/access/define";
import { finishAuthenticatorReset } from "@/actions/account";
import { secretForDisplay, totpUri } from "@/auth/totp";
import { organisationName } from "@/data/public";
import { pendingAuthenticator } from "@/data/team";
import { EnrolForm } from "@/ui/enrol-form";
import { Narrow, PageTitle, TextLink } from "@/ui/page";
import { qrDataUri } from "@/ui/qr";

// AUTH-8: replacing the authenticator app. The old one keeps working until
// the new one's first code is confirmed.
export default definePage({ roles: ["admin", "staff", "viewer"] }, async function ReplaceAuthenticator({ caller }) {
  const t = await getTranslations("Enrol");
  const a = await getTranslations("Account");
  const f = await getTranslations("Fields");
  const c = await getTranslations("Common");
  const pending = await pendingAuthenticator({ caller });
  const issuer = (await organisationName()) || "GoodVMS";
  return (
    <Narrow>
      <PageTitle lead={a("authenticatorLead")}>{a("authenticator")}</PageTitle>
      <EnrolForm
        action={finishAuthenticatorReset}
        qr={pending ? await qrDataUri(totpUri(issuer, pending.email, pending.secret)) : null}
        secret={pending ? secretForDisplay(pending.secret) : null}
        doneHref="/team/account"
        codes={false}
        doneMessage={a("authenticatorDone")}
        labels={{
          step1: t("step1"),
          manual: t("manual"),
          step2: t("step2"),
          code: f("code"),
          submit: t("submit"),
          working: c("working"),
          expired: a("authenticatorDone"),
          codesTitle: "",
          codesLead: "",
          codesDone: "",
        }}
      />
      <TextLink href="/team/account">{c("back")}</TextLink>
    </Narrow>
  );
});
