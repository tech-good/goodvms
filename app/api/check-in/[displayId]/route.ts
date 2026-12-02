import { appOrigin } from "@/access/cookies";
import { definePublicRoute } from "@/access/define";
import { displayView } from "@/data/checkin";
import { qrPath } from "@/domain/qr";

export const dynamic = "force-dynamic";

// CHK-2, CHK-3, CHK-7: the display's current code, asked for as each one
// ends. The QR code is made here, on the server, as a path for an SVG.
export const GET = definePublicRoute(async (_request, { params }) => {
  const { displayId } = (await params) as { displayId: string };
  const view = await displayView({}, displayId);
  const headers = { "Cache-Control": "no-store", "Content-Type": "application/json; charset=utf-8" };
  if (view.state !== "live") return new Response(JSON.stringify({ state: view.state }), { headers, status: view.state === "unknown" ? 404 : 200 });
  const url = `${appOrigin()}/check-in/${displayId}/${view.token}`;
  return new Response(JSON.stringify({ state: "live", ...qrPath(url), short: view.short, url, nextIn: view.changesAt - Date.now() }), { headers });
});

