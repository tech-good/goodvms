// Branding rules (BRD-1 to BRD-3): readable colours and safe logo files.

/** WCAG 2.2 relative luminance of a #rrggbb colour. */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** The light theme's page colour and the text drawn on the accent. */
export const PAPER = "#f7f8f5";
export const ACCENT_INK = "#ffffff";
export const AA = 4.5;

export type AccentProblem = "format" | "on-paper" | "under-text";

/**
 * BRD-2: the accent colours links and headings on the page, and buttons'
 * backgrounds under white text, so both must reach WCAG AA's 4.5:1.
 */
export function checkAccent(hex: string): AccentProblem | null {
  if (!/^#[0-9a-f]{6}$/.test(hex)) return "format";
  if (contrast(hex, PAPER) < AA) return "on-paper";
  if (contrast(hex, ACCENT_INK) < AA) return "under-text";
  return null;
}

export type LogoType = "image/png" | "image/jpeg" | "image/webp";
export const MAX_LOGO_BYTES = 1024 * 1024; // BRD-1 (assumed)

/**
 * BRD-1, BRD-3: the logo's type, from its first bytes rather than its name
 * or the browser's say-so. SVG, which can carry scripts, is never accepted.
 */
export function sniffLogo(bytes: Uint8Array): LogoType | null {
  const b = (i: number) => bytes[i];
  if (bytes.length >= 8 && b(0) === 0x89 && b(1) === 0x50 && b(2) === 0x4e && b(3) === 0x47 && b(4) === 0x0d && b(5) === 0x0a && b(6) === 0x1a && b(7) === 0x0a) return "image/png";
  if (bytes.length >= 3 && b(0) === 0xff && b(1) === 0xd8 && b(2) === 0xff) return "image/jpeg";
  if (bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP") return "image/webp";
  return null;
}

/** BRD-5: the home page's slideshow has three photos. */
export const PHOTO_SLOTS = [1, 2, 3] as const;
export type PhotoSlot = (typeof PHOTO_SLOTS)[number];
export const MAX_PHOTO_BYTES = 8 * 1024 * 1024; // BRD-5 (assumed)
/** The widths each photo is stored at: one for wide screens, one for phones. */
export const PHOTO_WIDTHS = { large: 1920, small: 960 } as const;
export const MAX_ALT_LENGTH = 200;

export function isPhotoSlot(n: number): n is PhotoSlot {
  return (PHOTO_SLOTS as readonly number[]).includes(n);
}
