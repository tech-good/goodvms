import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { definePage } from "@/access/define";
import { agreeToNewNotice } from "@/actions/volunteer";
import { noticeToReview } from "@/data/volunteers";
import { Form, Hidden } from "@/ui/form";
import { Narrow, PageTitle } from "@/ui/page";

// PRV-1: a newly published notice, agreed to before going on.
export default definePage({ roles: ["volunteer"] }, async function ReviewNotice({ caller }) {
  const notice = await noticeToReview({ caller });
  if (!notice) redirect("/me");
  const t = await getTranslations("NoticeReview");
  const c = await getTranslations("Common");
  return (
    <Narrow>
      <PageTitle lead={t("lead", { version: notice.version })}>{t("title")}</PageTitle>
      <div className="rounded-md border border-line bg-surface p-4 whitespace-pre-line">{notice.text}</div>
      <Form action={agreeToNewNotice} submit={t("agree")} pendingLabel={c("working")}>
        <Hidden name="version" value={String(notice.version)} />
      </Form>
    </Narrow>
  );
});
