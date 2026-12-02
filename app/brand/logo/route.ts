import { definePublicRoute } from "@/access/define";
import { logo } from "@/data/public";

export const dynamic = "force-dynamic";

// BRD-1: the organisation's logo, for every page's header. Served with the
// type found in its bytes, never as SVG (BRD-3); the front guard adds
// nosniff and a deny-all policy.
export const GET = definePublicRoute(async () => {
  const image = await logo();
  if (!image) return new Response("Not found\n", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  return new Response(new Uint8Array(image.data), {
    headers: {
      "Content-Type": image.contentType,
      "Content-Length": String(image.data.length),
      "Cache-Control": "public, max-age=3600",
      "Last-Modified": image.updatedAt.toUTCString(),
    },
  });
});
