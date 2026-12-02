import { definePublicRoute } from "@/access/define";
import { listingPhotoBytes, type ListingKind } from "@/data/listing-photos";

export const dynamic = "force-dynamic";

const notFound = () => new Response("Not found\n", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });

// EVT-5, PRG-8: an event's or programme's photo, always WebP (re-encoded on
// upload). `?w=960` asks for the narrower copy, for phones. A volunteers-only
// listing's photo needs a signed-in person, as its page does.
export const GET = definePublicRoute(async (request, { params, getCaller }) => {
  const { kind, id } = (await params) as { kind: string; id: string };
  if (kind !== "events" && kind !== "programmes") return notFound();
  const size = new URL(request.url).searchParams.get("w") === "960" ? "small" : "large";
  const image = await listingPhotoBytes({ caller: await getCaller() }, kind as ListingKind, id, size);
  if (!image) return notFound();
  return new Response(new Uint8Array(image.data), {
    headers: {
      "Content-Type": "image/webp",
      "Content-Length": String(image.data.length),
      // Each new photo gets a new address (?v=), so a copy can be kept long; private, as some aren't public.
      "Cache-Control": "private, max-age=86400",
      "Last-Modified": image.updatedAt.toUTCString(),
    },
  });
});
