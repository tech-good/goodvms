import { getTranslations } from "next-intl/server";
import { definePublic } from "@/access/define";
import { signUp } from "@/actions/volunteer";
import { signUpForm } from "@/data/volunteers";
import { Checkbox, Field, Form, Hidden } from "@/ui/form";
import { Narrow, PageTitle, TextLink } from "@/ui/page";
import { readIntent } from "@/ui/intent";
import { ProfileFields } from "@/ui/profile-fields";

// VOL-1, VOL-2, VOL-9: sign-up, with the privacy notice to agree to.
export default definePublic(async function SignUp({ caller, searchParams }) {
  const intent = await readIntent(caller, await searchParams);
  const t = await getTranslations("SignUp");
  const f = await getTranslations("Fields");
  const c = await getTranslations("Common");
  const h = await getTranslations("Home");
  const form = await signUpForm({});

  if (!form.notice) {
    return (
      <Narrow>
        <PageTitle lead={t("closed")}>{t("title")}</PageTitle>
      </Narrow>
    );
  }
  return (
    <Narrow>
      <PageTitle lead={intent.lead ?? t("lead")}>{t("title")}</PageTitle>
      <Form action={signUp} submit={t("submit")} pendingLabel={c("working")}>
        <Hidden name="noticeVersion" value={String(form.notice.version)} />
        <Hidden name="role" value={intent.roleId} />
        <Hidden name="programme" value={intent.programmeId} />
        <Field name="email" type="email" label={f("email")} autoComplete="email" inputMode="email" dir="ltr" required />
        <ProfileFields fields={form.fields} skillTags={form.skillTags} />
        {form.fields.dateOfBirth !== "required" ? <Checkbox name="olderThan" label={t("olderThan", { age: form.age })} /> : null}
        <section aria-labelledby="notice" className="flex flex-col gap-2">
          <h2 id="notice" className="font-semibold">
            {t("notice", { version: form.notice.version })}
          </h2>
          <div tabIndex={0} className="max-h-64 overflow-y-auto rounded-md border border-line bg-surface p-3 whitespace-pre-line">
            {form.notice.text}
          </div>
        </section>
        <Checkbox name="consent" label={t("consent")} />
      </Form>
      <p>
        {t("haveAccount")} <TextLink href={`/sign-in${intent.query}`}>{h("signIn")}</TextLink>
      </p>
    </Narrow>
  );
});
