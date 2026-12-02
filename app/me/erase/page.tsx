import { getTranslations } from "next-intl/server";
import { definePage } from "@/access/define";
import { eraseMe } from "@/actions/privacy";
import { Checkbox, Form } from "@/ui/form";
import { Narrow, PageTitle, TextLink } from "@/ui/page";

// PRV-6: a volunteer erases their own account.
export default definePage({ roles: ["volunteer"] }, async function EraseMe() {
  const t = await getTranslations("Me");
  const c = await getTranslations("Common");
  return (
    <Narrow>
      <PageTitle lead={t("eraseLead")}>{t("eraseTitle")}</PageTitle>
      <Form action={eraseMe} submit={t("eraseSubmit")} pendingLabel={c("working")} danger>
        <Checkbox name="confirm" label={t("eraseConfirm")} />
      </Form>
      <TextLink href="/me">{c("back")}</TextLink>
    </Narrow>
  );
});
