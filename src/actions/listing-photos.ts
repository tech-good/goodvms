"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { defineFormAction, defineUploadAction, type FormState } from "@/access/define";
import { removeListingPhoto, setListingPhoto, type Listing } from "@/data/listing-photos";

// EVT-5, PRG-8: staff add, replace and remove an event's or programme's
// photo. Which one comes from a hidden field.

const managers = ["admin", "staff"] as const;
const uuid = z.uuid();

function listingOf(formData: FormData): Listing | null {
  const eventId = String(formData.get("eventId") ?? "");
  const programmeId = String(formData.get("programmeId") ?? "");
  if (uuid.safeParse(eventId).success) return { eventId };
  if (uuid.safeParse(programmeId).success) return { programmeId };
  return null;
}
const pageOf = (l: Listing) => ("eventId" in l ? `/team/events/${l.eventId}` : `/team/programmes/${l.programmeId}`);

export const uploadListingPhoto = defineUploadAction({ roles: managers, field: "photo" }, async (file, caller, formData): Promise<FormState> => {
  const t = await getTranslations("ListingPhoto");
  const listing = listingOf(formData);
  const alt = String(formData.get("alt") ?? "");
  if (!listing) return { message: t("problem.not-found") };
  const problem = await setListingPhoto({ caller }, listing, new Uint8Array(await file.arrayBuffer()), alt);
  if (problem === "alt") return { errors: { alt: t("problem.alt") }, values: { alt } };
  if (problem) return { errors: { photo: t(`problem.${problem}`) }, values: { alt } };
  revalidatePath(pageOf(listing));
  return { ok: true, data: { notice: t("saved") } };
});

export const deleteListingPhoto = defineFormAction(
  { roles: managers, input: z.union([z.object({ eventId: uuid }), z.object({ programmeId: uuid })]) },
  async (listing, caller): Promise<FormState> => {
    await removeListingPhoto({ caller }, listing);
    revalidatePath(pageOf(listing));
    return { ok: true, data: { notice: (await getTranslations("ListingPhoto"))("removed") } };
  },
);
