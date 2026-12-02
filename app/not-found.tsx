import { getTranslations } from "next-intl/server";
import { Narrow, PageTitle, TextLink } from "@/ui/page";

// Any address that doesn't exist, in the site's own look, with the way back.
export default async function NotFound() {
  const t = await getTranslations("NotFound");
  return (
    <Narrow>
      <PageTitle lead={t("lead")}>{t("title")}</PageTitle>
      <ul className="flex flex-col gap-2">
        <li>
          <TextLink href="/events">{t("events")}</TextLink>
        </li>
        <li>
          <TextLink href="/programmes">{t("programmes")}</TextLink>
        </li>
        <li>
          <TextLink href="/">{t("home")}</TextLink>
        </li>
      </ul>
    </Narrow>
  );
}
