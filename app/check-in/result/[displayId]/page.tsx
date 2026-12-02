import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { definePublic } from "@/access/define";
import { checkInTitle } from "@/data/checkin";
import { Narrow, PageTitle, TextLink } from "@/ui/page";

export const metadata: Metadata = { robots: { index: false, follow: false } };

const OUTCOMES = ["checked-in", "already", "not-signed-up", "closed", "team"] as const;

// CHK-4 to CHK-6: what happened when a volunteer checked in. The outcome
// is in the address; it reveals nothing that wasn't on the screen.
export default definePublic(async function Result({ params, searchParams, caller }) {
  const { displayId } = (await params) as { displayId: string };
  const r = (await searchParams).r;
  const outcome = OUTCOMES.find((o) => o === r) ?? "closed";
  const t = await getTranslations("CheckIn");
  const title = (await checkInTitle({}, displayId)) ?? "";
  const ok = outcome === "checked-in" || outcome === "already";
  return (
    <Narrow>
      <PageTitle lead={t(`result.${outcome}.lead`, { title })}>{t(`result.${outcome}.title`)}</PageTitle>
      {ok ? (
        <p role="status" className="rounded-md bg-ok-soft px-3 py-2 font-medium">
          {t("result.thanks")}
        </p>
      ) : null}
      {outcome === "closed" ? <TextLink href="/check-in">{t("typeInstead")}</TextLink> : null}
      {caller.kind === "person" && caller.role === "volunteer" ? <TextLink href="/me">{t("yourProfile")}</TextLink> : null}
    </Narrow>
  );
});
