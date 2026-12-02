import { getTranslations } from "next-intl/server";
import { definePublic } from "@/access/define";
import { Narrow, PageTitle } from "@/ui/page";

export default definePublic(async function CheckEmail() {
  const t = await getTranslations("CheckEmail");
  return (
    <Narrow>
      <PageTitle lead={t("lead")}>{t("title")}</PageTitle>
    </Narrow>
  );
});
