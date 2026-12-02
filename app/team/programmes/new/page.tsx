import { getTranslations } from "next-intl/server";
import { definePage } from "@/access/define";
import { createProgrammeAction } from "@/actions/programmes";
import { getSettings } from "@/data/settings";
import { Narrow, PageTitle } from "@/ui/page";
import { ProgrammeForm } from "@/ui/programme-form";

// PRG-1, PRG-2: a new programme and its schedule.
export default definePage({ roles: ["admin", "staff"] }, async function NewProgramme({ caller }) {
  const t = await getTranslations("TeamProgrammes");
  const c = await getTranslations("Common");
  const { timeZone } = await getSettings({ caller });
  return (
    <Narrow>
      <PageTitle>{t("newTitle")}</PageTitle>
      <ProgrammeForm action={createProgrammeAction} submit={t("create")} pendingLabel={c("working")} timeZone={timeZone} />
    </Narrow>
  );
});
