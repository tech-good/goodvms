import { getTranslations } from "next-intl/server";
import { definePublic } from "@/access/define";
import { unsubscribeFromLink } from "@/actions/messaging";
import { unsubscribeIsValid } from "@/data/messaging";
import { Form, Hidden } from "@/ui/form";
import { Narrow, PageTitle } from "@/ui/page";

// EML-5: stopping announcements from the link in one. Opening the page
// changes nothing, since mail scanners open links too; the button does.
export default definePublic(async function Unsubscribe({ params }) {
  const { token } = (await params) as { token: string };
  const t = await getTranslations("Unsubscribe");
  const c = await getTranslations("Common");
  if (!(await unsubscribeIsValid({}, token))) {
    return (
      <Narrow>
        <PageTitle lead={t("invalid")}>{t("title")}</PageTitle>
      </Narrow>
    );
  }
  return (
    <Narrow>
      <PageTitle lead={t("lead")}>{t("title")}</PageTitle>
      <Form action={unsubscribeFromLink} submit={t("submit")} pendingLabel={c("working")} successMessage={t("done")}>
        <Hidden name="token" value={token} />
      </Form>
    </Narrow>
  );
});
