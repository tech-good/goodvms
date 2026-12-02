import { defineRoute } from "@/access/define";
import { exportOwnData } from "@/data/privacy";
import { demoFile, demoJson } from "@/demo/mode";

export const dynamic = "force-dynamic";

// PRV-4: everything held about the volunteer, as a JSON download.
export const GET = defineRoute({ roles: ["volunteer"] }, async (_request, { caller }) => {
  const data = await exportOwnData({ caller });
  return new Response(JSON.stringify(demoJson(data), null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${demoFile(`my-volunteer-data-${data.exportedAt.slice(0, 10)}.json`)}"`,
      "Cache-Control": "no-store",
    },
  });
});
