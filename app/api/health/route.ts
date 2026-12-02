import { definePublicRoute } from "@/access/define";
import { databaseIsUp } from "@/data/health";

export const dynamic = "force-dynamic";

// Public, so it says only whether the app and its database are up.
export const GET = definePublicRoute(async () => {
  const ok = await databaseIsUp();
  return Response.json({ status: ok ? "ok" : "unavailable" }, { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store" } });
});
