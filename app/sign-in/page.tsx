import { getTranslations } from "next-intl/server";
import { definePublic } from "@/access/define";
import { requestLink } from "@/actions/volunteer";
import { Field, Form, Hidden } from "@/ui/form";
import { readIntent } from "@/ui/intent";
import { Narrow, PageTitle, TextLink } from "@/ui/page";

// VOL-6: volunteers sign in with an emailed link; they have no password.
// PUB-4: arriving from an event's "Sign up" or a programme's "Join", that goes with the link.
export default definePublic(async function SignIn({ caller, searchParams }) {
  const intent = await readIntent(caller, await searchParams);
  const t = await getTranslations("SignIn");
  const p = await getTranslations("Portal");
  const f = await getTranslations("Fields");
  const c = await getTranslations("Common");
  const h = await getTranslations("Home");
  const ci = await getTranslations("CheckIn");
  return (
    <Narrow>
      <PageTitle lead={intent.lead ?? t("lead")}>{intent.checkinId ? ci("signInTitle") : intent.lead ? (intent.programmeId ? p("intentProgrammeTitle") : p("intentTitle")) : t("title")}</PageTitle>
      <Form action={requestLink} submit={t("submit")} pendingLabel={c("working")}>
        <Hidden name="role" value={intent.roleId} />
        <Hidden name="programme" value={intent.programmeId} />
        <Hidden name="checkin" value={intent.checkinId} />
        <Field name="email" type="email" label={f("email")} autoComplete="email" inputMode="email" dir="ltr" required />
      </Form>
      <p>
        {t("new")} <TextLink href={`/sign-up${intent.query}`}>{h("signUp")}</TextLink>
      </p>
    </Narrow>
  );
});
