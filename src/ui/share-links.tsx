import { getTranslations } from "next-intl/server";
import { SHARE_SERVICES, shareUrl } from "@/domain/links";
import { NativeShare } from "./native-share";

// PUB-19: share a public event or programme. Plain links that open each
// service's own share page; nothing is loaded from them here.
export async function ShareLinks({ url, title }: { url: string; title: string }) {
  const t = await getTranslations("Share");
  return (
    <section aria-labelledby="share" className="flex flex-col gap-3">
      <h2 id="share" className="text-lg font-semibold">
        {t("title")}
      </h2>
      <ul className="flex flex-wrap items-center gap-2">
        <NativeShare url={url} title={title} label={t("device")} />
        {SHARE_SERVICES.map((s) => (
          <li key={s}>
            <a
              href={shareUrl(s, url, title)}
              rel="noopener noreferrer"
              target={s === "email" ? undefined : "_blank"}
              className="inline-block rounded-full border border-line bg-surface px-3 py-1.5 text-sm font-medium underline-offset-2 hover:underline"
            >
              {t(`via.${s}`)}
              {s === "email" ? null : <span className="sr-only"> {t("newTab")}</span>}
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
