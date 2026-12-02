import { definePublicRoute } from "@/access/define";
import { photo } from "@/data/public";
import { isPhotoSlot } from "@/domain/brand";

export const dynamic = "force-dynamic";

// BRD-5: an admin's photo for the home page's slideshow, always WebP
// (re-encoded on upload). `?w=960` asks for the narrower copy, for phones.
export const GET = definePublicRoute(async (request, { params }) => {
  const slot = Number((await params).slot);
  const size = new URL(request.url).searchParams.get("w") === "960" ? "small" : "large";
  const image = isPhotoSlot(slot) ? await photo(slot, size) : null;
  if (!image) return new Response("Not found\n", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  return new Response(new Uint8Array(image.data), {
    headers: {
      "Content-Type": "image/webp",
      "Content-Length": String(image.data.length),
      // Each new photo gets a new address (?v=), so a copy can be kept long.
      "Cache-Control": "public, max-age=86400",
      "Last-Modified": image.updatedAt.toUTCString(),
    },
  });
});
