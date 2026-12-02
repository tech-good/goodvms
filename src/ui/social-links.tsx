import { getTranslations } from "next-intl/server";
import { SOCIAL_NETWORKS, type SocialLinks as Links, type SocialNetwork } from "@/data/schema";

// BRD-7: the organisation's website and social pages, in the footer. The
// icons are drawn here, not loaded from the networks: a letter or two in a
// circle (a globe for the website), which needs no one's logo files and no
// outside request.

const MARKS: Record<SocialNetwork, string> = { website: "www", facebook: "f", instagram: "IG", linkedin: "in", youtube: "YT", x: "X", tiktok: "TT" };

function Mark({ network }: { network: SocialNetwork }) {
  // The website is a globe: "www" in a dark circle read as a broken logo.
  if (network === "website")
    return (
      <svg aria-hidden="true" viewBox="0 0 32 32" className="size-8 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.8">
        <circle cx="16" cy="16" r="13" />
        <ellipse cx="16" cy="16" rx="5.5" ry="13" />
        <path d="M3 16h26M5.5 9h21M5.5 23h21" />
      </svg>
    );
  const text = MARKS[network];
  return (
    <svg aria-hidden="true" viewBox="0 0 32 32" className="size-8 shrink-0">
      <circle cx="16" cy="16" r="15" fill="currentColor" />
      <text x="16" y="16" dominantBaseline="central" textAnchor="middle" fill="var(--color-paper)" fontSize={text.length > 2 ? 9 : 12} fontWeight="700" fontFamily="inherit">
        {text}
      </text>
    </svg>
  );
}

export async function SocialLinks({ links }: { links: Links }) {
  const t = await getTranslations("Footer");
  const present = SOCIAL_NETWORKS.filter((n) => links[n]);
  if (!present.length) return null;
  return (
    <nav aria-label={t("social")}>
      <ul className="flex flex-wrap items-center gap-3">
        {present.map((n) => (
          <li key={n}>
            <a href={links[n]} rel="noopener noreferrer me" className="flex items-center gap-2 text-ink underline-offset-2 hover:underline">
              <Mark network={n} />
              <span className={n === "website" ? "" : "sr-only"}>{t(`networks.${n}`)}</span>
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
