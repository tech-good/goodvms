import { definePublicRoute } from "@/access/define";
import { icon } from "@/data/public";

export const dynamic = "force-dynamic";

// BRD-8: the site's icon, made from the logo, as a 32- or 180-pixel PNG.
// Without a logo there is none here; pages use the bundled /icon.svg.
export const GET = definePublicRoute(async (_request, { params }) => {
  const size = Number((await params).size);
  const image = size === 32 || size === 180 ? await icon(size) : null;
  if (!image) return new Response("Not found\n", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  return new Response(new Uint8Array(image.data), {
    headers: {
      "Content-Type": "image/png",
      "Content-Length": String(image.data.length),
      // Each new logo gets a new address (?v=), so a copy can be kept long.
      "Cache-Control": "public, max-age=86400",
      "Last-Modified": image.updatedAt.toUTCString(),
    },
  });
});
