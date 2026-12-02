import { getTranslations } from "next-intl/server";

/**
 * DEMO-4: on every page of a demo, above everything: black on yellow,
 * printed too, with no way to close it, and a region screen readers
 * announce. Branding settings don't reach it.
 */
export async function DemoBanner() {
  const t = await getTranslations("Demo");
  return (
    <section aria-label={t("label")} role="region" className="demo-banner border-b-4 border-black bg-[#ffd400] px-4 py-2 text-center font-semibold text-black">
      <strong>{t("label")}:</strong> {t("banner")}
    </section>
  );
}
