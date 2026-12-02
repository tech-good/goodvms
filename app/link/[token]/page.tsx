import { getTranslations } from "next-intl/server";
import { definePublic } from "@/access/define";
import { continueWithLink } from "@/actions/volunteer";
import { linkIsValid } from "@/data/volunteers";
import { Form, Hidden } from "@/ui/form";
import { Narrow, PageTitle, TextLink } from "@/ui/page";

// VOL-3, VOL-6. Opening the link only shows a button: mail scanners open
// links too, and mustn't use them up.
export default definePublic(async function Link({ params }) {
  const { token } = (await params) as { token: string };
  const t = await getTranslations("Link");
  const c = await getTranslations("Common");
  if (!(await linkIsValid({}, token))) {
    return (
      <Narrow>
        <PageTitle lead={t("expired")}>{t("title")}</PageTitle>
        <TextLink href="/sign-in">{t("newLink")}</TextLink>
      </Narrow>
    );
  }
  return (
    <Narrow>
      <PageTitle lead={t("lead")}>{t("title")}</PageTitle>
      <Form action={continueWithLink} submit={c("continue")} pendingLabel={c("working")}>
        <Hidden name="token" value={token} />
      </Form>
    </Narrow>
  );
});
