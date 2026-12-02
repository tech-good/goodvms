import { getTranslations } from "next-intl/server";
import { definePublic } from "@/access/define";
import { teamSignIn } from "@/actions/team-auth";
import { Field, Form } from "@/ui/form";
import { Narrow, PageTitle, TextLink } from "@/ui/page";

// AUTH-1: a password, then a code. No "remember me" (SESS-3).
export default definePublic(async function TeamSignIn({ searchParams }) {
  const { expired } = await searchParams;
  const t = await getTranslations("TeamSignIn");
  const f = await getTranslations("Fields");
  const c = await getTranslations("Common");
  const h = await getTranslations("Home");
  return (
    <Narrow>
      <PageTitle lead={t("lead")}>{t("title")}</PageTitle>
      {expired ? (
        <p role="status" className="rounded-md bg-ok-soft px-3 py-2">
          {t("expired")}
        </p>
      ) : null}
      <Form action={teamSignIn} submit={t("submit")} pendingLabel={c("working")}>
        <Field name="email" type="email" label={f("email")} autoComplete="username" inputMode="email" dir="ltr" required />
        <Field name="password" type="password" label={f("password")} autoComplete="current-password" required />
      </Form>
      <p>
        {t("volunteers")} <TextLink href="/sign-in">{h("signIn")}</TextLink>
      </p>
    </Narrow>
  );
});
