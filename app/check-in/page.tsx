import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { definePublic } from "@/access/define";
import { checkInWithCode } from "@/actions/checkin";
import { Field, Form } from "@/ui/form";
import { Narrow, PageTitle } from "@/ui/page";

export const metadata: Metadata = { robots: { index: false, follow: false } };

// CHK-4: for a phone that can't scan, the short code on the check-in screen.
export default definePublic(async function CheckIn() {
  const t = await getTranslations("CheckIn");
  const c = await getTranslations("Common");
  return (
    <Narrow>
      <PageTitle lead={t("typeLead")}>{t("typeTitle")}</PageTitle>
      <Form action={checkInWithCode} submit={t("typeSubmit")} pendingLabel={c("working")}>
        <Field name="code" label={t("code")} hint={t("codeHint")} required autoComplete="off" />
      </Form>
    </Narrow>
  );
});
