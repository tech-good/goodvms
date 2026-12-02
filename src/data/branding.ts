import { eq } from "drizzle-orm";
import { z } from "zod";
import { requirePermission } from "@/access/policies";
import { checkAccent, isPhotoSlot, MAX_ALT_LENGTH, MAX_LOGO_BYTES, MAX_PHOTO_BYTES, sniffLogo, type AccentProblem } from "@/domain/brand";
import { checkSocialLink } from "@/domain/links";
import { encodePhoto, iconsFromLogo } from "@/media/photo";
import { appendAudit } from "./audit";
import { resolveDb, type DataContext } from "./context";
import { brandLogo, brandPhotos, settings, SOCIAL_NETWORKS, type SocialLinks } from "./schema";

// BRD-1 to BRD-3, BRD-5: the organisation's name, logo, accent colour,
// welcome text, footer and home page photos. Plain text and checked colours only: no HTML, CSS,
// scripts or SVG.

export const brandingInput = z.object({
  welcomeText: z.string().trim().max(1000).default(""),
  footerContact: z.string().trim().max(500).default(""),
  accentColour: z
    .string()
    .trim()
    .toLowerCase()
    .default("")
    .refine((v) => v === "" || /^#[0-9a-f]{6}$/.test(v), "Use a colour such as #1f6f5c."),
  // PUB-18
  mapService: z.enum(["openstreetmap", "google", "apple"]).default("openstreetmap"),
  // BRD-7: one field per network, social_<network>; https only.
  ...Object.fromEntries(
    SOCIAL_NETWORKS.map((n) => [
      `social_${n}`,
      z
        .string()
        .trim()
        .max(300)
        .default("")
        .refine((v) => v === "" || checkSocialLink(v) !== null, "Use an address starting https://, such as https://www.example.org."),
    ]),
  ) as Record<`social_${(typeof SOCIAL_NETWORKS)[number]}`, z.ZodDefault<z.ZodString>>,
});

export async function updateBranding(ctx: DataContext, input: z.input<typeof brandingInput>): Promise<{ accent: AccentProblem } | null> {
  requirePermission(ctx.caller, "settings.update");
  const v = brandingInput.parse(input);
  if (v.accentColour) {
    const problem = checkAccent(v.accentColour);
    if (problem) return { accent: problem };
  }
  const db = resolveDb(ctx);
  const socialLinks: SocialLinks = {};
  for (const n of SOCIAL_NETWORKS) {
    const url = v[`social_${n}`] ? checkSocialLink(v[`social_${n}`]) : null;
    if (url) socialLinks[n] = url;
  }
  await db.transaction(async (tx) => {
    await tx
      .update(settings)
      .set({ welcomeText: v.welcomeText, footerContact: v.footerContact, accentColour: v.accentColour, mapService: v.mapService, socialLinks, updatedAt: new Date() })
      .where(eq(settings.id, 1));
    await appendAudit(tx, ctx.caller, "branding.update", "settings", "1");
  });
  return null;
}

export type LogoProblem = "too-big" | "type" | "empty";

export async function setLogo(ctx: DataContext, bytes: Uint8Array): Promise<LogoProblem | null> {
  requirePermission(ctx.caller, "settings.update");
  if (!bytes.length) return "empty";
  if (bytes.length > MAX_LOGO_BYTES) return "too-big";
  const contentType = sniffLogo(bytes);
  if (!contentType) return "type";
  // BRD-8: the site's icons come from the logo; a logo they can't be made from isn't one.
  const icons = await iconsFromLogo(bytes);
  if (!icons) return "type";
  const db = resolveDb(ctx);
  await db.transaction(async (tx) => {
    const values = { contentType, data: Buffer.from(bytes), ...icons, updatedAt: new Date() };
    await tx.insert(brandLogo).values({ id: 1, ...values }).onConflictDoUpdate({ target: brandLogo.id, set: values });
    await appendAudit(tx, ctx.caller, "branding.logo", "settings", "1");
  });
  return null;
}

export async function removeLogo(ctx: DataContext) {
  requirePermission(ctx.caller, "settings.update");
  const db = resolveDb(ctx);
  await db.transaction(async (tx) => {
    await tx.delete(brandLogo).where(eq(brandLogo.id, 1));
    await appendAudit(tx, ctx.caller, "branding.logo-removed", "settings", "1");
  });
}

export type PhotoProblem = "empty" | "too-big" | "type" | "unreadable" | "alt";

/**
 * BRD-5: puts an admin's photo in one of the slideshow's three places,
 * re-encoded so none of the uploaded file's metadata is kept.
 */
export async function setPhoto(ctx: DataContext, slot: number, bytes: Uint8Array, alt: string): Promise<PhotoProblem | null> {
  requirePermission(ctx.caller, "settings.update");
  if (!isPhotoSlot(slot)) throw new Error("No such photo.");
  const text = alt.trim();
  if (!text || text.length > MAX_ALT_LENGTH) return "alt";
  if (!bytes.length) return "empty";
  if (bytes.length > MAX_PHOTO_BYTES) return "too-big";
  if (!sniffLogo(bytes)) return "type";
  const photo = await encodePhoto(bytes);
  if (!photo) return "unreadable";
  const db = resolveDb(ctx);
  const values = { alt: text, large: photo.large, small: photo.small, updatedAt: new Date() };
  await db.transaction(async (tx) => {
    await tx.insert(brandPhotos).values({ slot, ...values }).onConflictDoUpdate({ target: brandPhotos.slot, set: values });
    await appendAudit(tx, ctx.caller, "branding.photo", "settings", String(slot));
  });
  return null;
}

/** BRD-5: puts the default photo back in one of the slideshow's places. */
export async function removePhoto(ctx: DataContext, slot: number) {
  requirePermission(ctx.caller, "settings.update");
  if (!isPhotoSlot(slot)) throw new Error("No such photo.");
  const db = resolveDb(ctx);
  await db.transaction(async (tx) => {
    await tx.delete(brandPhotos).where(eq(brandPhotos.slot, slot));
    await appendAudit(tx, ctx.caller, "branding.photo-removed", "settings", String(slot));
  });
}
