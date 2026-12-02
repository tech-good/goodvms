import type { Metadata } from "next";
import { isDemo } from "@/demo/mode";

// PUB-8: every public page gets its own title and description, a canonical
// URL on the organisation's domain, Open Graph and social-card tags.
// PUB-13: everything else is left out of search engines.

export function portalMetadata(options: { title: string; description: string; path: string; siteName: string; index?: boolean; type?: "website" | "article"; image?: string; imageAlt?: string }): Metadata {
  const { title, description, path, siteName, index = true, type = "website", image, imageAlt } = options;
  return {
    title,
    description,
    alternates: { canonical: path },
    // DEMO-4: a demo asks search engines to keep out entirely.
    robots: index && !isDemo() ? { index: true, follow: true } : { index: false, follow: !isDemo() },
    // EVT-5, PRG-8: a listing's photo is its preview when shared.
    openGraph: { title, description, url: path, siteName, type, locale: "en", ...(image ? { images: [{ url: image, alt: imageAlt }] } : {}) },
    twitter: image ? { card: "summary_large_image", title, description, images: [image] } : { card: "summary", title, description },
  };
}

export const noIndex: Metadata = { robots: { index: false, follow: false } };
