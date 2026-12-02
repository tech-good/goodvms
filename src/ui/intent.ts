import { getTranslations } from "next-intl/server";
import type { Caller } from "@/access/roles";
import { roleSummary } from "@/data/events";
import { programmeSummary } from "@/data/programmes-portal";
import { passedDisplay } from "@/access/checkin-pass";
import { checkInTitle } from "@/data/checkin";

// PUB-4: a visitor who started signing up for a role, or joining a
// programme, carries it through sign-in and sign-up in the address.

export type PageIntent = { roleId: string; programmeId: string; checkinId: string; lead: string | null; query: string };

export async function readIntent(caller: Caller, params: Record<string, string | string[] | undefined>): Promise<PageIntent> {
  const p = await getTranslations("Portal");
  const { role, programme, checkin } = params;
  // CHK-4: only with a pass for that display (plan 5.6).
  if (typeof checkin === "string" && checkin === (await passedDisplay())) {
    const title = await checkInTitle({}, checkin);
    if (title) return { roleId: "", programmeId: "", checkinId: checkin, lead: (await getTranslations("CheckIn"))("signInLead", { title }), query: "" };
  }
  if (typeof role === "string") {
    const s = await roleSummary({ caller }, role);
    if (s) return { roleId: role, programmeId: "", checkinId: "", lead: p("intent", { role: s.role, event: s.eventTitle }), query: `?role=${role}` };
  }
  if (typeof programme === "string") {
    const s = await programmeSummary({ caller }, programme);
    if (s) return { roleId: "", programmeId: programme, checkinId: "", lead: p("intentProgramme", { programme: s.title }), query: `?programme=${programme}` };
  }
  return { roleId: "", programmeId: "", checkinId: "", lead: null, query: "" };
}
