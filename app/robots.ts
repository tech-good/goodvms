import type { MetadataRoute } from "next";
import { connection } from "next/server";
import { appOrigin } from "@/access/cookies";
import { isDemo } from "@/demo/mode";

// PUB-11: points search engines at the sitemap, and away from pages that
// aren't part of the portal (PUB-13). Those also say noindex themselves.
export default async function robots(): Promise<MetadataRoute.Robots> {
  await connection();
  const origin = appOrigin();
  // DEMO-4: nothing in a demo is for search engines.
  if (isDemo()) return { rules: [{ userAgent: "*", disallow: "/" }] };
  return {
    rules: [{ userAgent: "*", allow: "/", disallow: ["/team", "/me", "/link/", "/setup/", "/invitation/", "/api/"] }],
    sitemap: `${origin}/sitemap.xml`,
  };
}
