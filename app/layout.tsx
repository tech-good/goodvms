import type { Metadata } from "next";
import Link from "next/link";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getTranslations } from "next-intl/server";
import { headers } from "next/headers";
import { connection } from "next/server";
import type { ReactNode } from "react";
import { appOrigin } from "@/access/cookies";
import { getCaller } from "@/access/caller";
import { brand, menu } from "@/data/public";
import { MenuDropdown } from "@/ui/menu-dropdown";
import { isDemo } from "@/demo/mode";
import { DemoBanner } from "@/ui/demo-banner";
import { SocialLinks } from "@/ui/social-links";
import "./globals.css";

export async function generateMetadata(): Promise<Metadata> {
  const org = await brand();
  const name = org.name || "Volunteer";
  const v = org.logoVersion;
  // DEMO-4: "[DEMO]" in every tab, a badged icon, and nothing for search engines.
  const demo = isDemo();
  return {
    metadataBase: new URL(appOrigin()),
    title: demo ? { default: `[DEMO] ${name}`, template: `[DEMO] %s · ${name}` } : { default: name, template: `%s · ${name}` },
    // BRD-8: icons made from the logo, or the bundled one until there is a logo.
    icons: demo
      ? { icon: [{ url: "/icon-demo.svg", type: "image/svg+xml" }] }
      : v
      ? { icon: [{ url: `/brand/icon/32?v=${v}`, type: "image/png", sizes: "32x32" }], apple: [{ url: `/brand/icon/180?v=${v}`, sizes: "180x180" }] }
      : { icon: [{ url: "/icon.svg", type: "image/svg+xml" }] },
    // Pages opt in to search engines one by one (PUB-13).
    robots: { index: false, follow: false },
  };
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Every page renders per request: it shows live settings, and the
  // Content Security Policy's nonce needs it (HRD-4).
  await connection();
  const locale = await getLocale();
  const t = await getTranslations();
  const org = await brand();
  const next = await menu();
  const name = org.name;
  const caller = await getCaller();
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <html lang={locale} dir="ltr">
      <head>
        {/* BRD-1, BRD-2: the organisation's accent, checked for contrast, on light screens. */}
        {org.accentColour ? (
          <style nonce={nonce}>{`@media not all and (prefers-color-scheme: dark) { :root { --color-accent: ${org.accentColour}; } }`}</style>
        ) : null}
      </head>
      <body className="flex min-h-dvh flex-col font-sans leading-relaxed">
        {isDemo() ? <DemoBanner /> : null}
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:start-4 focus:top-4 focus:rounded-md focus:bg-surface focus:p-2">
          {t("Common.skipToContent")}
        </a>
        <header className="border-b border-line bg-surface">
          <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
            <Link href="/" className="flex items-center gap-3 text-lg font-semibold">
              {org.logoVersion ? (
                // eslint-disable-next-line @next/next/no-img-element -- served by /brand/logo, already sized by the admin
                <img src={`/brand/logo?v=${org.logoVersion}`} alt="" className="h-10 w-auto max-w-40 object-contain" />
              ) : null}
              <span>{name || t("Home.title")}</span>
            </Link>
            <nav aria-label={t("Home.menu")} className="ms-auto flex flex-wrap items-center gap-x-5 gap-y-1">
              {next.events.length ? (
                <MenuDropdown label={t("Home.events")} items={next.events} all={{ label: t("Home.seeAll"), href: "/events" }} />
              ) : (
                <Link href="/events" className="font-medium underline-offset-2 hover:underline">
                  {t("Home.events")}
                </Link>
              )}
              {next.programmes.length ? (
                <MenuDropdown label={t("Home.programmes")} items={next.programmes} all={{ label: t("Home.seeAllProgrammes"), href: "/programmes" }} />
              ) : null}
              {caller.kind === "person" ? (
                <Link href={caller.role === "volunteer" ? "/me" : "/team"} className="font-medium underline-offset-2 hover:underline">
                  {caller.role === "volunteer" ? t("Home.yourProfile") : t("Home.teamPages")}
                </Link>
              ) : (
                <Link href="/sign-in" className="font-medium underline-offset-2 hover:underline">
                  {t("Home.signIn")}
                </Link>
              )}
            </nav>
          </div>
        </header>
        <NextIntlClientProvider>
          <main id="main" className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-8 px-4 py-10">
            {children}
          </main>
        </NextIntlClientProvider>
        {/* Two balanced rows: who the organisation is and where to find it, then the small print. */}
        <footer className="border-t border-line bg-surface">
          <div className="mx-auto flex max-w-5xl flex-col gap-5 px-4 py-8 text-sm">
            {org.footerContact || Object.keys(org.socialLinks).length ? (
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                {org.footerContact ? <p className="whitespace-pre-line text-ink">{org.footerContact}</p> : <span />}
                <SocialLinks links={org.socialLinks} />
              </div>
            ) : null}
            <div className="flex flex-col gap-2 border-t border-line pt-4 text-muted sm:flex-row sm:items-center sm:justify-between">
              <span>{t("Footer.poweredBy")}</span>
              {/* Only for people not signed in: the header already links a signed-in person to their pages. */}
              {caller.kind === "person" ? null : (
                <Link href="/team/sign-in" className="underline underline-offset-2">
                  {t("Common.teamSignIn")}
                </Link>
              )}
            </div>
          </div>
        </footer>
      </body>
    </html>
  );
}
