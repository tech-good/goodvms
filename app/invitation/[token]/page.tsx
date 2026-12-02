import { getTranslations } from "next-intl/server";
import { definePublic } from "@/access/define";
import { acceptTeamInvitation } from "@/actions/team-auth";
import { invitationDetails } from "@/data/team";
import { Field, Form, Hidden } from "@/ui/form";
import { Narrow, PageTitle } from "@/ui/page";

// STF-2: an invited team member sets a password, then an authenticator app.
export default definePublic(async function Invitation({ params }) {
  const { token } = (await params) as { token: string };
  const t = await getTranslations("Invitation");
  const f = await getTranslations("Fields");
  const c = await getTranslations("Common");
  const details = await invitationDetails({}, token);
  if (!details) {
    return (
      <Narrow>
        <PageTitle lead={t("invalid")}>{t("title")}</PageTitle>
      </Narrow>
    );
  }
  return (
    <Narrow>
      <PageTitle lead={t("lead", { role: details.role })}>{t("title")}</PageTitle>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
        <dt className="font-medium">{t("name")}</dt>
        <dd>{details.fullName}</dd>
        <dt className="font-medium">{t("email")}</dt>
        <dd dir="ltr">{details.email}</dd>
      </dl>
      <Form action={acceptTeamInvitation} submit={t("submit")} pendingLabel={c("working")}>
        <Hidden name="token" value={token} />
        <input type="email" name="username" value={details.email} autoComplete="username" readOnly hidden />
        <Field name="password" type="password" label={f("password")} hint={f("passwordHint")} autoComplete="new-password" required />
      </Form>
    </Narrow>
  );
});
