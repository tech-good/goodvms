import { getTranslations } from "next-intl/server";
import { COOKIES, readCookie } from "@/access/cookies";
import { definePublic } from "@/access/define";
import { confirmEnrolment } from "@/actions/team-auth";
import { getSettings } from "@/data/settings";
import { enrolment } from "@/data/team";
import { secretForDisplay, totpUri } from "@/auth/totp";
import { EnrolForm } from "@/ui/enrol-form";
import { Narrow, PageTitle } from "@/ui/page";
import { qrDataUri } from "@/ui/qr";

// AUTH-3, AUTH-7, STF-2: a new team member's authenticator app. Its
// authority is the enrolment cookie set after their password.
export default definePublic(async function Enrol() {
  const t = await getTranslations("Enrol");
  const f = await getTranslations("Fields");
  const c = await getTranslations("Common");
  const attempt = await readCookie(COOKIES.attempt);
  const state = attempt ? await enrolment({}, attempt) : null;
  const issuer = (await getSettings({ caller: { kind: "anonymous" } })).organisationName || "GoodVMS";
  return (
    <Narrow>
      <PageTitle lead={t("lead")}>{t("title")}</PageTitle>
      <EnrolForm
        action={confirmEnrolment}
        qr={state ? await qrDataUri(totpUri(issuer, state.email, state.secret)) : null}
        secret={state ? secretForDisplay(state.secret) : null}
        doneHref="/team"
        labels={{
          step1: t("step1"),
          manual: t("manual"),
          step2: t("step2"),
          code: f("code"),
          submit: t("submit"),
          working: c("working"),
          expired: t("expired"),
          codesTitle: t("codesTitle"),
          codesLead: t("codesLead"),
          codesDone: t("codesDone"),
        }}
      />
    </Narrow>
  );
});
