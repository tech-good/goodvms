"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { defineFormAction, defineUploadAction, type FormState } from "@/access/define";
import { brandingInput, removeLogo, removePhoto, setLogo, setPhoto, updateBranding } from "@/data/branding";

// BRD-1 to BRD-3, BRD-5. Admins only.

export const saveBranding = defineFormAction({ roles: ["admin"], input: brandingInput }, async (input, caller): Promise<FormState> => {
  const t = await getTranslations("Branding");
  const result = await updateBranding({ caller }, input);
  if (result) return { errors: { accentColour: t(`accent.${result.accent}`) }, values: input };
  revalidatePath("/", "layout");
  return { ok: true, data: { notice: t("saved") } };
});

export const uploadLogo = defineUploadAction({ roles: ["admin"], field: "logo" }, async (file, caller): Promise<FormState> => {
  const t = await getTranslations("Branding");
  const problem = await setLogo({ caller }, new Uint8Array(await file.arrayBuffer()));
  if (problem) return { errors: { logo: t(`logoProblem.${problem}`) } };
  revalidatePath("/", "layout");
  return { ok: true, data: { notice: t("logoSaved") } };
});

export const deleteLogo = defineFormAction({ roles: ["admin"], input: z.object({}) }, async (_input, caller) => {
  await removeLogo({ caller });
  revalidatePath("/", "layout");
  return { ok: true, data: { notice: (await getTranslations("Branding"))("logoRemoved") } };
});

// BRD-5: the home page's photos. The slot comes from a hidden field.
export const uploadPhoto = defineUploadAction({ roles: ["admin"], field: "photo" }, async (file, caller, formData): Promise<FormState> => {
  const t = await getTranslations("Branding");
  const slot = Number(formData.get("slot"));
  const alt = String(formData.get("alt") ?? "");
  const problem = await setPhoto({ caller }, slot, new Uint8Array(await file.arrayBuffer()), alt);
  if (problem === "alt") return { errors: { alt: t("photoProblem.alt") }, values: { alt } };
  if (problem) return { errors: { photo: t(`photoProblem.${problem}`) }, values: { alt } };
  revalidatePath("/", "layout");
  return { ok: true, data: { notice: t("photoSaved") } };
});

export const deletePhoto = defineFormAction({ roles: ["admin"], input: z.object({ slot: z.coerce.number().int() }) }, async ({ slot }, caller) => {
  await removePhoto({ caller }, slot);
  revalidatePath("/", "layout");
  return { ok: true, data: { notice: (await getTranslations("Branding"))("photoRemoved") } };
});
