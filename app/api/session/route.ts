import { definePublicRoute } from "@/access/define";
import { COOKIES, readCookie } from "@/access/cookies";
import { findSession } from "@/data/sessions";

export const dynamic = "force-dynamic";

// When the caller's own session ends if left idle (SESS-4), for the idle
// warning. Reading it isn't activity. It tells the cookie's holder only
// about their own session.
export const GET = definePublicRoute(async () => {
  const token = await readCookie(COOKIES.session);
  const session = token ? await findSession(token, { touch: false }) : null;
  // Time left rather than a time of day, so a wrong clock on the device
  // doesn't matter.
  const remainingMs = session?.idleExpiresAt ? session.idleExpiresAt.getTime() - Date.now() : null;
  return Response.json({ remainingMs }, { headers: { "Cache-Control": "no-store" } });
});
