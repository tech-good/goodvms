import { defineRoute } from "@/access/define";
import { exportAllVolunteers } from "@/data/privacy";
import { demoFile, demoJson } from "@/demo/mode";

export const dynamic = "force-dynamic";

// ACC-7: every volunteer's data, for admins with a fresh code. Logged, and
// every admin is alerted (AUD-2).
export const GET = defineRoute({ roles: ["admin"], stepUp: true }, async (_request, { caller }) => {
  const data = await exportAllVolunteers({ caller });
  return new Response(JSON.stringify(demoJson(data), null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${demoFile(`volunteers-${data.exportedAt.slice(0, 10)}.json`)}"`,
      "Cache-Control": "no-store",
    },
  });
});
