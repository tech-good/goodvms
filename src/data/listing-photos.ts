import { eq } from "drizzle-orm";
import { z } from "zod";
import { requirePermission } from "@/access/policies";
import type { Caller } from "@/access/roles";
import { MAX_ALT_LENGTH, MAX_PHOTO_BYTES, sniffLogo } from "@/domain/brand";
import { encodePhoto } from "@/media/photo";
import { appendAudit } from "./audit";
import { resolveDb, type DataContext } from "./context";
import type { Database } from "./db";
import { events, listingPhotos, programmes } from "./schema";

// EVT-5, PRG-8: one photo for an event or a programme, shown on its public
// page. Uploads are handled as the home page's photos are (BRD-5): checked
// by their first bytes, re-encoded, and stored without their metadata.

export type Listing = { eventId: string } | { programmeId: string };
export type ListingKind = "events" | "programmes";

const where = (l: Listing) => ("eventId" in l ? eq(listingPhotos.eventId, l.eventId) : eq(listingPhotos.programmeId, l.programmeId));
const idOf = (l: Listing) => ("eventId" in l ? l.eventId : l.programmeId);
const subject = (l: Listing) => ("eventId" in l ? "event" : "programme");

export type ListingPhotoProblem = "empty" | "too-big" | "type" | "unreadable" | "alt" | "not-found";

/** EVT-5, PRG-8: adds or replaces the photo, with its alternative text. */
export async function setListingPhoto(ctx: DataContext, listing: Listing, bytes: Uint8Array, alt: string): Promise<ListingPhotoProblem | null> {
  requirePermission(ctx.caller, "events.manage");
  if (!z.uuid().safeParse(idOf(listing)).success) return "not-found";
  const text = alt.trim();
  if (!text || text.length > MAX_ALT_LENGTH) return "alt";
  if (!bytes.length) return "empty";
  if (bytes.length > MAX_PHOTO_BYTES) return "too-big";
  if (!sniffLogo(bytes)) return "type";
  const db = resolveDb(ctx);
  const table = "eventId" in listing ? events : programmes;
  const [exists] = await db.select({ id: table.id }).from(table).where(eq(table.id, idOf(listing)));
  if (!exists) return "not-found";
  const photo = await encodePhoto(bytes);
  if (!photo) return "unreadable";
  await db.transaction(async (tx) => {
    const values = { alt: text, large: photo.large, small: photo.small, updatedAt: new Date() };
    const [current] = await tx.select({ id: listingPhotos.id }).from(listingPhotos).where(where(listing));
    if (current) await tx.update(listingPhotos).set(values).where(eq(listingPhotos.id, current.id));
    else await tx.insert(listingPhotos).values({ ...listing, ...values });
    await appendAudit(tx, ctx.caller, `${subject(listing)}.photo`, subject(listing), idOf(listing));
  });
  return null;
}

export async function removeListingPhoto(ctx: DataContext, listing: Listing): Promise<void> {
  requirePermission(ctx.caller, "events.manage");
  if (!z.uuid().safeParse(idOf(listing)).success) return;
  const db = resolveDb(ctx);
  await db.transaction(async (tx) => {
    const removed = await tx.delete(listingPhotos).where(where(listing)).returning({ id: listingPhotos.id });
    if (removed.length) await appendAudit(tx, ctx.caller, `${subject(listing)}.photo-removed`, subject(listing), idOf(listing));
  });
}

export type ListingPhotoInfo = { alt: string; version: number };

/** What a page needs to show the photo: its text, and a version for its address. Nothing when there's none. */
export async function listingPhotoInfo(ctx: Pick<DataContext, "db">, listing: Listing): Promise<ListingPhotoInfo | null> {
  if (!z.uuid().safeParse(idOf(listing)).success) return null;
  const [row] = await resolveDb(ctx).select({ alt: listingPhotos.alt, updatedAt: listingPhotos.updatedAt }).from(listingPhotos).where(where(listing));
  return row ? { alt: row.alt, version: row.updatedAt.getTime() } : null;
}

/**
 * The photo's bytes, for its address. Only where the event or programme
 * itself may be seen: volunteers-only ones' photos need a signed-in person.
 */
export async function listingPhotoBytes(ctx: { caller: Caller; db?: Database }, kind: ListingKind, id: string, size: "large" | "small") {
  if (!z.uuid().safeParse(id).success) return null;
  const db = resolveDb(ctx);
  const table = kind === "events" ? events : programmes;
  const [listing] = await db.select({ visibility: table.visibility }).from(table).where(eq(table.id, id));
  if (!listing || (listing.visibility !== "public" && ctx.caller.kind !== "person")) return null;
  const [row] = await db
    .select({ data: size === "large" ? listingPhotos.large : listingPhotos.small, updatedAt: listingPhotos.updatedAt })
    .from(listingPhotos)
    .where(kind === "events" ? eq(listingPhotos.eventId, id) : eq(listingPhotos.programmeId, id));
  return row ?? null;
}
