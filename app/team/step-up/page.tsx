import { getTranslations } from "next-intl/server";
import { definePage } from "@/access/define";
import { confirmStepUp } from "@/actions/team-auth";
import { Field, Form, Hidden } from "@/ui/form";
import { Narrow, PageTitle } from "@/ui/page";

// SESS-2: a fresh code before a sensitive action.
export default definePage({ roles: ["admin", "staff", "viewer"] }, async function StepUp({ searchParams }) {
  const { next } = await searchParams;
  const t = await getTranslations("StepUp");
  const f = await getTranslations("Fields");
  const c = await getTranslations("Common");
  return (
    <Narrow>
      <PageTitle lead={t("lead")}>{t("title")}</PageTitle>
      <Form action={confirmStepUp} submit={t("submit")} pendingLabel={c("working")}>
        <Hidden name="next" value={typeof next === "string" ? next : "/team"} />
        <Field name="code" label={f("codeOrRecovery")} autoComplete="one-time-code" dir="ltr" required />
      </Form>
    </Narrow>
  );
});
