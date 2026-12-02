import { getTranslations } from "next-intl/server";
import { definePublic } from "@/access/define";
import { teamSignInCode } from "@/actions/team-auth";
import { Field, Form } from "@/ui/form";
import { Narrow, PageTitle } from "@/ui/page";

// AUTH-1, AUTH-7: the code from the app, or a recovery code.
export default definePublic(async function TeamSignInCode() {
  const t = await getTranslations("TeamSignIn");
  const f = await getTranslations("Fields");
  const c = await getTranslations("Common");
  return (
    <Narrow>
      <PageTitle lead={t("codeLead")}>{t("codeTitle")}</PageTitle>
      <Form action={teamSignInCode} submit={t("codeSubmit")} pendingLabel={c("working")}>
        <Field name="code" label={f("codeOrRecovery")} autoComplete="one-time-code" dir="ltr" required />
      </Form>
    </Narrow>
  );
});
