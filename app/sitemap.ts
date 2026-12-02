import type { MetadataRoute } from "next";
import { connection } from "next/server";
import { appOrigin } from "@/access/cookies";
import { sitemapEvents } from "@/data/events";
import { programmePath } from "@/data/programmes";
import { sitemapProgrammes } from "@/data/programmes-portal";
import { eventPath } from "@/domain/events";

// PUB-11: the portal's public pages. Ended, cancelled and volunteers-only
// events and programmes, and every page outside the portal, are left out
// (PUB-13, PUB-15).
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  await connection();
  const origin = appOrigin();
  const [events, programmes] = await Promise.all([sitemapEvents(), sitemapProgrammes()]);
  return [
    { url: `${origin}/`, changeFrequency: "daily", priority: 1 },
    { url: `${origin}/events`, changeFrequency: "daily", priority: 0.9 },
    ...events.map((e) => ({ url: origin + eventPath(e), lastModified: e.updatedAt, changeFrequency: "weekly" as const, priority: 0.8 })),
    ...(programmes.length ? [{ url: `${origin}/programmes`, changeFrequency: "daily" as const, priority: 0.9 }] : []),
    ...programmes.map((p) => ({ url: origin + programmePath(p), lastModified: p.updatedAt, changeFrequency: "weekly" as const, priority: 0.8 })),
  ];
}
