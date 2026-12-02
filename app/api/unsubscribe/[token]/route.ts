import { definePublicRoute } from "@/access/define";
import { unsubscribe } from "@/data/messaging";

export const dynamic = "force-dynamic";

// EML-5: one-click unsubscribe from an email app (RFC 8058). The token is
// the authority; it opts its holder out of announcements and nothing else.
export const POST = definePublicRoute(async (_request, { params }) => {
  const { token } = (await params) as { token: string };
  const ok = await unsubscribe({}, token);
  return new Response(ok ? "Unsubscribed\n" : "Not found\n", { status: ok ? 200 : 404, headers: { "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8" } });
});

/** Someone opening the header's link in a browser gets the page instead. */
export const GET = definePublicRoute(async (request, { params }) => {
  const { token } = (await params) as { token: string };
  return Response.redirect(new URL(`/unsubscribe/${encodeURIComponent(token)}`, request.url), 303);
});
