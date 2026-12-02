import { getTranslations } from "next-intl/server";
import { definePage } from "@/access/define";
import { sendAnnouncement } from "@/actions/messaging";
import { announcementAudience } from "@/data/messaging";
import { Checkbox, Field, Form, TextArea } from "@/ui/form";
import { PageTitle } from "@/ui/page";

// EML-5: news for every volunteer who hasn't opted out.
export default definePage({ roles: ["admin", "staff"] }, async function Announcements({ caller }) {
  const t = await getTranslations("Messages");
  const c = await getTranslations("Common");
  const audience = await announcementAudience({ caller });
  return (
    <div className="flex max-w-2xl flex-col gap-6">
      <PageTitle lead={t("announceLead")}>{t("announceTitle")}</PageTitle>
      <p className="rounded-md border border-line bg-surface px-4 py-3">{t("audience", audience)}</p>
      <Form action={sendAnnouncement} submit={t("sendTo", { count: audience.recipients })} pendingLabel={c("working")}>
        <Field name="subject" label={t("subject")} required />
        <TextArea name="body" label={t("body")} hint={t("bodyHint")} rows={8} />
        <Checkbox name="confirm" label={t("announceConfirm", { count: audience.recipients })} />
      </Form>
    </div>
  );
});
