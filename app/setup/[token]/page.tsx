import { getTranslations } from "next-intl/server";
import { definePublic } from "@/access/define";
import { createFirstAdmin } from "@/actions/team-auth";
import { firstAdminLinkIsValid } from "@/data/team";
import { Field, Form, Hidden } from "@/ui/form";
import { Narrow, PageTitle } from "@/ui/page";

// The first admin, from the link `vms install` prints. No default accounts.
export default definePublic(async function SetUp({ params }) {
  const { token } = (await params) as { token: string };
  const t = await getTranslations("SetUp");
  const f = await getTranslations("Fields");
  const c = await getTranslations("Common");
  if (!(await firstAdminLinkIsValid({}, token))) {
    return (
      <Narrow>
        <PageTitle lead={t("invalid")}>{t("title")}</PageTitle>
      </Narrow>
    );
  }
  return (
    <Narrow>
      <PageTitle lead={t("lead")}>{t("title")}</PageTitle>
      <Form action={createFirstAdmin} submit={t("submit")} pendingLabel={c("working")}>
        <Hidden name="token" value={token} />
        <Field name="fullName" label={f("fullName")} autoComplete="name" required />
        <Field name="email" type="email" label={f("email")} autoComplete="username" inputMode="email" dir="ltr" required />
        <Field name="password" type="password" label={f("password")} hint={f("passwordHint")} autoComplete="new-password" required />
      </Form>
    </Narrow>
  );
});
