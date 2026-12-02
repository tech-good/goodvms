import { desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { requirePermission } from "@/access/policies";
import { isValidTimeZone } from "@/domain/events";
import { appendAudit } from "./audit";
import { resolveDb, type DataContext } from "./context";
import { noticeVersions, OPTIONAL_FIELDS, settings, type ProfileFields } from "./schema";
import { demoName } from "@/demo/mode";

export { OPTIONAL_FIELDS };

// The organisation's settings. They hold no personal data, so anyone may
// read them; only admins may change them, after a fresh code (SESS-2).

export type Settings = typeof settings.$inferSelect;

export async function getSettings(ctx: Pick<DataContext, "caller" | "db">): Promise<Settings> {
  const db = resolveDb(ctx);
  const [row] = await db.select().from(settings).where(eq(settings.id, 1));
  if (!row) throw new Error("The settings row is missing; run the migrations.");
  return { ...row, organisationName: demoName(row.organisationName) };
}

const fieldSetting = z.enum(["off", "optional", "required"]);

export const settingsInput = z.object({
  organisationName: z.string().trim().max(120),
  /** BRD-4: events are entered and shown in this time zone. */
  timeZone: z.string().refine(isValidTimeZone, "Choose a time zone from the list, such as Asia/Singapore."),
  portalTitle: z.string().trim().max(70).default(""),
  portalDescription: z.string().trim().max(160).default(""),
  guardianConsentAge: z.coerce.number().int().min(13).max(21),
  sessionIdleMinutes: z.coerce.number().int().min(15).max(60),
  sessionMaxHours: z.coerce.number().int().min(4).max(12),
  cancellationCutoffHours: z.coerce.number().int().min(0).max(168),
  reminderHours: z.coerce.number().int().min(0).max(168),
  retentionMonths: z.coerce.number().int().min(6).max(120),
  auditRetentionMonths: z.coerce.number().int().min(3).max(120),
  profileFields: z.object(Object.fromEntries(OPTIONAL_FIELDS.map((f) => [f, fieldSetting])) as Record<keyof ProfileFields, typeof fieldSetting>),
  skillTags: z.array(z.string().trim().min(1).max(40)).max(50),
});

/** JSON with sorted keys: PostgreSQL's jsonb doesn't keep the order they were written in. */
function stable(value: unknown): string {
  return JSON.stringify(value, (_k, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b))) : v));
}

/** Settings whose change alerts every admin (AUD-2). */
const SECURITY_SETTINGS = ["guardianConsentAge", "sessionIdleMinutes", "sessionMaxHours", "profileFields", "retentionMonths", "auditRetentionMonths"] as const;

export async function updateSettings(ctx: DataContext, input: z.infer<typeof settingsInput>) {
  requirePermission(ctx.caller, "settings.update");
  const values = settingsInput.parse(input);
  const db = resolveDb(ctx);
  await db.transaction(async (tx) => {
    const [before] = await tx.select().from(settings).where(eq(settings.id, 1));
    await tx
      .update(settings)
      .set({
        ...values,
        // DEMO-4: a demo's name keeps "Demo".
        organisationName: demoName(values.organisationName),
        skillTags: [...new Set(values.skillTags)],
        updatedAt: new Date(),
        reviewedAt: new Date(),
        // VOL-14: a field that has just become required sends volunteers who lack it a reminder.
        ...(OPTIONAL_FIELDS.some((f) => values.profileFields[f] === "required" && before?.profileFields[f] !== "required") ? { fieldsRequiredAt: new Date() } : {}),
      })
      .where(eq(settings.id, 1));
    // AUD-2 alerts admins about security and privacy settings, not every change.
    const sensitive = SECURITY_SETTINGS.some((k) => stable(before?.[k]) !== stable(values[k]));
    await appendAudit(tx, ctx.caller, sensitive ? "settings.update" : "settings.update.general", "settings", "1");
  });
}

export type Notice = { version: number; text: string; publishedAt: Date };

export async function currentNotice(ctx: Pick<DataContext, "caller" | "db">): Promise<Notice | null> {
  const db = resolveDb(ctx);
  const [row] = await db.select().from(noticeVersions).orderBy(desc(noticeVersions.version)).limit(1);
  return row ?? null;
}

/** Publishes a new numbered version of the privacy notice (PRV-1). */
export async function publishNotice(ctx: DataContext, text: string): Promise<number> {
  requirePermission(ctx.caller, "settings.update");
  const body = z.string().trim().min(50).max(50_000).parse(text);
  const db = resolveDb(ctx);
  return db.transaction(async (tx) => {
    // Serialise publishers, so two can't take the same number.
    await tx.execute(sql`LOCK TABLE notice_versions IN SHARE ROW EXCLUSIVE MODE`);
    const [last] = await tx.select({ v: noticeVersions.version }).from(noticeVersions).orderBy(desc(noticeVersions.version)).limit(1);
    const version = (last?.v ?? 0) + 1;
    await tx.insert(noticeVersions).values({
      version,
      text: body,
      publishedBy: ctx.caller.kind === "person" ? ctx.caller.personId : null,
    });
    await appendAudit(tx, ctx.caller, "notice.publish", "notice", String(version));
    return version;
  });
}
