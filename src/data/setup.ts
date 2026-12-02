import { and, count, eq, inArray } from "drizzle-orm";
import { requirePermission } from "@/access/policies";
import { resolveDb, type DataContext } from "./context";
import { brandLogo, brandPhotos, events, noticeVersions, people, settings } from "./schema";

// OPS-1: after first-run setup, the admins' overview lists what's left to
// make the installation ready for volunteers. Each step is read from what
// the installation holds now, not from the audit log, which is pruned.

export type SetupStep = "notice" | "fields" | "branding" | "team" | "event";
export type SetupProgress = Record<SetupStep, boolean>;

export async function setupProgress(ctx: Pick<DataContext, "caller" | "db">): Promise<SetupProgress> {
  requirePermission(ctx.caller, "settings.update");
  const db = resolveDb(ctx);
  const [[notice], [s], [logo], [photo], [team], [event]] = await Promise.all([
    db.select({ n: count() }).from(noticeVersions),
    db.select({ reviewedAt: settings.reviewedAt, welcomeText: settings.welcomeText, footerContact: settings.footerContact, accentColour: settings.accentColour }).from(settings).where(eq(settings.id, 1)),
    db.select({ n: count() }).from(brandLogo),
    db.select({ n: count() }).from(brandPhotos),
    // Invited members count: the step is to invite them, not to wait for them.
    db.select({ n: count() }).from(people).where(and(eq(people.kind, "team"), inArray(people.status, ["invited", "active"]))),
    db.select({ n: count() }).from(events),
  ]);
  return {
    notice: notice!.n > 0,
    fields: Boolean(s?.reviewedAt),
    branding: Boolean(s?.welcomeText || s?.footerContact || s?.accentColour) || logo!.n > 0 || photo!.n > 0,
    team: team!.n > 1,
    event: event!.n > 0,
  };
}
