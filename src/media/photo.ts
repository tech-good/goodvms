import sharp from "sharp";
import { PHOTO_WIDTHS } from "@/domain/brand";

// BRD-5: every uploaded photo is decoded and saved again as WebP, at two
// widths. Nothing of the original file survives: not its metadata (such
// as where a phone took it), nor anything hidden after the image data.

/** Larger images than this are refused rather than decoded: about 50 megapixels. */
const MAX_PIXELS = 50_000_000;

export type EncodedPhoto = { large: Buffer; small: Buffer };

/**
 * BRD-8: square PNG icons from the logo, for browser tabs (32 pixels) and
 * phone home screens (180). A wide logo is fitted inside, on transparency.
 */
export async function iconsFromLogo(bytes: Uint8Array): Promise<{ icon32: Buffer; icon180: Buffer } | null> {
  try {
    const icon = (size: number) =>
      sharp(bytes, { limitInputPixels: MAX_PIXELS, failOn: "error" })
        .rotate()
        .resize({ width: size, height: size, fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
        .png()
        .toBuffer();
    const [icon32, icon180] = await Promise.all([icon(32), icon(180)]);
    return { icon32, icon180 };
  } catch {
    return null;
  }
}

export async function encodePhoto(bytes: Uint8Array): Promise<EncodedPhoto | null> {
  try {
    // rotate() applies the camera's orientation before the metadata goes.
    const upright = await sharp(bytes, { limitInputPixels: MAX_PIXELS, failOn: "error" }).rotate().toBuffer();
    const encode = (width: number) => sharp(upright).resize({ width, withoutEnlargement: true }).webp({ quality: 75 }).toBuffer();
    const [large, small] = await Promise.all([encode(PHOTO_WIDTHS.large), encode(PHOTO_WIDTHS.small)]);
    return { large, small };
  } catch {
    return null;
  }
}

/**
 * CRT-4: the signature image, re-encoded as PNG at most 600 by 200 pixels,
 * so nothing of the uploaded file but the picture is kept.
 */
export async function encodeSignature(bytes: Uint8Array): Promise<Buffer | null> {
  try {
    return await sharp(bytes, { limitInputPixels: MAX_PIXELS, failOn: "error" })
      .rotate()
      .resize({ width: 600, height: 200, fit: "inside", withoutEnlargement: true })
      .png()
      .toBuffer();
  } catch {
    return null;
  }
}
