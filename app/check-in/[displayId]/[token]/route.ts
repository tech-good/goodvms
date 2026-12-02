import { givePass } from "@/access/checkin-pass";
import { appOrigin } from "@/access/cookies";
import { definePublicRoute } from "@/access/define";
import { checkInWithToken, tokenIsCurrent } from "@/data/checkin";

export const dynamic = "force-dynamic";

// CHK-4 to CHK-6: what a check-in QR code opens. A signed-in volunteer is
// checked in at once; a signed-out visitor with a current code gets a pass
// and signs in first (plan 5.6). Only a phone's camera sees this address.
export const GET = definePublicRoute(async (_request, { params, getCaller }) => {
  const { displayId, token } = (await params) as { displayId: string; token: string };
  const caller = await getCaller();
  const go = (path: string) => Response.redirect(`${appOrigin()}${path}`, 303);
  if (caller.kind === "person" && caller.role === "volunteer") {
    const outcome = await checkInWithToken({ caller }, displayId, token);
    return go(`/check-in/result/${displayId}?r=${outcome}`);
  }
  if (!(await tokenIsCurrent({}, displayId, token))) return go(`/check-in/result/${displayId}?r=closed`);
  if (caller.kind === "person") return go(`/check-in/result/${displayId}?r=team`);
  await givePass(displayId);
  return go(`/sign-in?checkin=${displayId}`);
});
