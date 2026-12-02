import { and, asc, eq, gt, sql } from "drizzle-orm";
import { eventPath, slugify } from "@/domain/events";
import type { MapService } from "@/domain/links";
import { iconsFromLogo } from "@/media/photo";
import { PHOTO_SLOTS, type PhotoSlot } from "@/domain/brand";
import { getDb } from "./db";
import { brandLogo, brandPhotos, emailHealth, events, programmes, settings, type SocialLinks } from "./schema";
import { demoName } from "@/demo/mode";

// The few facts every page may show, whoever is looking: they hold no
// personal data. Layouts may read only this module (ACC-1).

export async function organisationName(): Promise<string> {
  const [row] = await getDb().select({ name: settings.organisationName }).from(settings).where(eq(settings.id, 1));
  return row?.name ?? "";
}

/** AUD-3: whether email is being delivered, for the team's banner. */
export async function emailIsHealthy(): Promise<boolean> {
  const [row] = await getDb().select({ ok: emailHealth.ok }).from(emailHealth).where(eq(emailHealth.id, 1));
  return row?.ok ?? true;
}

export type Brand = {
  name: string;
  welcomeText: string;
  footerContact: string;
  accentColour: string;
  logoVersion: number | null;
  socialLinks: SocialLinks;
  mapService: MapService;
};

/** BRD-1: what every page shows of the organisation. No personal data. */
export async function brand(): Promise<Brand> {
  const db = getDb();
  const [s] = await db
    .select({
      name: settings.organisationName,
      welcomeText: settings.welcomeText,
      footerContact: settings.footerContact,
      accentColour: settings.accentColour,
      socialLinks: settings.socialLinks,
      mapService: settings.mapService,
    })
    .from(settings)
    .where(eq(settings.id, 1));
  const [logo] = await db.select({ updatedAt: brandLogo.updatedAt }).from(brandLogo).where(eq(brandLogo.id, 1));
  return {
    name: demoName(s?.name ?? ""),
    welcomeText: s?.welcomeText ?? "",
    footerContact: s?.footerContact ?? "",
    accentColour: s?.accentColour ?? "",
    logoVersion: logo ? logo.updatedAt.getTime() : null,
    socialLinks: s?.socialLinks ?? {},
    mapService: s?.mapService ?? "openstreetmap",
  };
}

/** BRD-1: the logo itself, for /brand/logo. */
export async function logo(): Promise<{ contentType: string; data: Buffer; updatedAt: Date } | null> {
  const [row] = await getDb().select().from(brandLogo).where(eq(brandLogo.id, 1));
  return row ?? null;
}

/**
 * BRD-8: one of the icons made from the logo. A logo uploaded before icons
 * were made from it gets them made now, without being stored.
 */
export async function icon(size: 32 | 180): Promise<{ data: Buffer; updatedAt: Date } | null> {
  const [row] = await getDb().select().from(brandLogo).where(eq(brandLogo.id, 1));
  if (!row) return null;
  const stored = size === 32 ? row.icon32 : row.icon180;
  if (stored) return { data: stored, updatedAt: row.updatedAt };
  const made = await iconsFromLogo(row.data);
  return made ? { data: size === 32 ? made.icon32 : made.icon180, updatedAt: row.updatedAt } : null;
}

/** PUB-20: the next few public events and programmes, for the portal's menu. No personal data. */
export async function menu(): Promise<{ events: { title: string; path: string }[]; programmes: { title: string; path: string }[] }> {
  const db = getDb();
  const now = new Date();
  const [eventRows, programmeRows] = await Promise.all([
    db
      .select({ id: events.id, title: events.title })
      .from(events)
      .where(and(eq(events.status, "scheduled"), eq(events.visibility, "public"), gt(events.endsAt, now)))
      .orderBy(asc(events.startsAt))
      .limit(5),
    db
      .select({ id: programmes.id, title: programmes.title })
      .from(programmes)
      .where(
        and(
          eq(programmes.status, "active"),
          eq(programmes.visibility, "public"),
          sql`EXISTS (SELECT 1 FROM programme_sessions s WHERE s.programme_id = ${programmes.id} AND s.status = 'scheduled' AND s.ends_at > ${now})`,
        ),
      )
      .orderBy(asc(programmes.title))
      .limit(5),
  ]);
  return {
    events: eventRows.map((e) => ({ title: e.title, path: eventPath(e) })),
    programmes: programmeRows.map((p) => ({ title: p.title, path: `/programmes/${p.id}/${slugify(p.title)}` })),
  };
}

/** BRD-5: the slideshow's photos; `version` is null where the default is shown. */
export type HomePhoto = { slot: PhotoSlot; alt: string | null; version: number | null };

export async function homePhotos(): Promise<HomePhoto[]> {
  const rows = await getDb().select({ slot: brandPhotos.slot, alt: brandPhotos.alt, updatedAt: brandPhotos.updatedAt }).from(brandPhotos).orderBy(asc(brandPhotos.slot));
  return PHOTO_SLOTS.map((slot) => {
    const row = rows.find((r) => r.slot === slot);
    return { slot, alt: row?.alt ?? null, version: row ? row.updatedAt.getTime() : null };
  });
}

/** BRD-5: one of an admin's photos, at one of its widths, for /brand/photos/<slot>. */
export async function photo(slot: PhotoSlot, size: "large" | "small"): Promise<{ data: Buffer; updatedAt: Date } | null> {
  const column = size === "large" ? brandPhotos.large : brandPhotos.small;
  const [row] = await getDb().select({ data: column, updatedAt: brandPhotos.updatedAt }).from(brandPhotos).where(eq(brandPhotos.slot, slot));
  return row ?? null;
}

/** I18N-3: the organisation's time zone, which every date and time on screen follows. */
export async function organisationTimeZone(): Promise<string> {
  const [row] = await getDb().select({ tz: settings.timeZone }).from(settings).where(eq(settings.id, 1));
  return row?.tz || "UTC";
}
