import { getTranslations } from "next-intl/server";
import { definePage } from "@/access/define";
import { createEventAction } from "@/actions/events";
import { getSettings } from "@/data/settings";
import { EventForm } from "@/ui/event-form";
import { Narrow, PageTitle } from "@/ui/page";

export default definePage({ roles: ["admin", "staff"] }, async function NewEvent({ caller }) {
  const t = await getTranslations("TeamEvents");
  const { timeZone } = await getSettings({ caller });
  return (
    <Narrow>
      <PageTitle>{t("newTitle")}</PageTitle>
      <EventForm action={createEventAction} submit={t("create")} timeZone={timeZone} />
    </Narrow>
  );
});
