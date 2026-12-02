import { readFileSync } from "node:fs";
import path from "node:path";
import PDFDocument from "pdfkit";
import QRCode from "qrcode";
import sharp from "sharp";
import { isDemo } from "@/demo/mode";
import { createTranslator } from "use-intl/core";
import messages from "../../messages/en.json";

// CRT-4, CRT-10: certificates drawn with PDFKit in one of three fixed
// designs, on A4 landscape, in the organisation's accent colour, with its
// logo and a signatory. English for now (CRT-5 comes with languages).
// PDFs are made when needed and never stored (CRT-6).

export const DESIGNS = ["classic", "modern", "minimal"] as const;
export type Design = (typeof DESIGNS)[number];

/** What one certificate says, from its record. */
export type CertificateContent = {
  number: string;
  name: string;
  kind: "event" | "programme";
  activity: string;
  /** Local dates, YYYY-MM-DD; the same for an event. */
  from: string;
  to: string;
  minutes: number;
  /** For a programme: the sessions attended. */
  sessions?: number | null;
};

export type CertificateStyle = {
  design: Design;
  organisation: string;
  /** #rrggbb; the app's own green when the organisation hasn't chosen one. */
  accent: string;
  logo?: Uint8Array | null;
  signatory: { name: string; title: string; image?: Uint8Array | null };
  /** CRT-7: the verification page's address for a number, when verification is on. */
  verifyUrl?: ((number: string) => string) | null;
};

export const DEFAULT_ACCENT = "#1f6f5c";
const W = 841.89;
const H = 595.28;
const INK = "#1d2327";
const MUTED = "#56616b";

const t = createTranslator({
  locale: "en",
  messages,
  namespace: "Certificate",
  onError: (error) => {
    throw error;
  },
});

const FONT_FILES = {
  serif: "CrimsonText-Regular.ttf",
  serifBold: "CrimsonText-Bold.ttf",
  serifItalic: "CrimsonText-Italic.ttf",
  sans: "Lato-Regular.ttf",
  sansBold: "Lato-Bold.ttf",
  sansLight: "Lato-Light.ttf",
  script: "GreatVibes-Regular.ttf",
} as const;
type FontName = keyof typeof FONT_FILES;

let fonts: Record<FontName, Buffer> | undefined;
function loadFonts(): Record<FontName, Buffer> {
  if (!fonts) {
    const dir = path.join(process.env.VMS_DATA_DIR ?? path.join(process.cwd(), "data"), "fonts");
    fonts = Object.fromEntries(Object.entries(FONT_FILES).map(([k, file]) => [k, readFileSync(path.join(dir, file))])) as Record<FontName, Buffer>;
  }
  return fonts;
}

const dateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
export const formatDate = (local: string) => dateFormat.format(new Date(`${local}T12:00:00Z`));
export const hoursOf = (minutes: number) => Math.round((minutes / 60) * 10) / 10;

/** The lines of text a certificate carries, in reading order. */
export function wording(c: CertificateContent) {
  const hours = hoursOf(c.minutes);
  return {
    heading: t("heading"),
    presented: t("presented"),
    what: t(c.kind === "event" ? "forEvent" : "forProgramme", { activity: c.activity }),
    when:
      c.kind === "event"
        ? t("eventDetail", { date: formatDate(c.from), hours })
        : t("programmeDetail", { from: formatDate(c.from), to: formatDate(c.to), sessions: c.sessions ?? 0, hours }),
    number: t("number", { number: c.number }),
  };
}

/** PNG or JPEG for PDFKit; a WebP logo is converted. Unreadable images are left out. */
async function pdfImage(bytes: Uint8Array | null | undefined): Promise<Buffer | null> {
  if (!bytes?.length) return null;
  const b = Buffer.from(bytes);
  const isPng = b[0] === 0x89 && b[1] === 0x50;
  const isJpeg = b[0] === 0xff && b[1] === 0xd8;
  if (isPng || isJpeg) return b;
  try {
    return await sharp(b).png().toBuffer();
  } catch {
    return null;
  }
}

type Doc = InstanceType<typeof PDFDocument>;
type Prepared = Omit<CertificateStyle, "logo" | "signatory"> & { logo: Buffer | null; signatory: { name: string; title: string; image: Buffer | null } };

/** One PDF with a page per certificate (a batch, CRT-9, is many pages). */
export async function renderCertificates(certificates: CertificateContent[], style: CertificateStyle): Promise<Buffer> {
  const f = loadFonts();
  const prepared: Prepared = {
    ...style,
    accent: /^#[0-9a-f]{6}$/i.test(style.accent) ? style.accent : DEFAULT_ACCENT,
    logo: await pdfImage(style.logo),
    signatory: { ...style.signatory, image: await pdfImage(style.signatory.image) },
  };
  // An embedded font from the start: PDFKit's built-in fonts read files the bundle doesn't have.
  const doc = new PDFDocument({
    size: "A4",
    layout: "landscape",
    margin: 0,
    autoFirstPage: false,
    font: f.sans as unknown as string,
    info: {
      // DEMO-4: a demo's certificates say so in their title too.
      Title: `${isDemo() ? "[DEMO] " : ""}${certificates.length === 1 ? `${t("heading")}: ${certificates[0]!.name}` : t("heading")}`,
      Author: style.organisation,
      Creator: "GoodVMS",
    },
  });
  for (const [name, data] of Object.entries(f)) doc.registerFont(name, data);
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  for (const c of certificates) {
    doc.addPage();
    if (prepared.design === "modern") modern(doc, c, prepared);
    else if (prepared.design === "minimal") minimal(doc, c, prepared);
    else classic(doc, c, prepared);
    // DEMO-4: a demo's certificates carry a watermark across the page.
    if (isDemo()) {
      doc.save().rotate(-28, { origin: [W / 2, H / 2] }).font("sansBold").fontSize(190).fillColor("#c62828").fillOpacity(0.13);
      doc.text("DEMO", 0, H / 2 - 110, { width: W, align: "center", lineBreak: false });
      doc.fillOpacity(1).restore();
    }
  }
  doc.end();
  return done;
}

// ---- shared pieces ------------------------------------------------------------

function centred(doc: Doc, text: string, y: number, font: FontName, size: number, colour: string, options: { x?: number; width?: number; spacing?: number } = {}) {
  const x = options.x ?? 0;
  const width = options.width ?? W;
  doc.font(font).fontSize(size).fillColor(colour);
  // Long names and titles shrink to fit one line.
  let s = size;
  while (s > 10 && doc.fontSize(s).widthOfString(text, { characterSpacing: options.spacing ?? 0 }) > width - 40) s -= 1;
  doc.fontSize(s).text(text, x, y, { width, align: "center", characterSpacing: options.spacing ?? 0, lineBreak: false });
}

function logo(doc: Doc, style: Prepared, x: number, y: number, w: number, h: number, align: "center" | "left" | "right" = "center") {
  if (!style.logo) return;
  try {
    doc.image(style.logo, x, y, { fit: [w, h], align: align === "left" ? undefined : align, valign: "center" });
  } catch {
    // An image PDFKit can't read is left out rather than failing the certificate.
  }
}

function signature(doc: Doc, style: Prepared, x: number, y: number, width: number, font: FontName, bold: FontName) {
  const { name, title, image } = style.signatory;
  if (!name && !title && !image) return;
  if (image) {
    try {
      doc.image(image, x, y - 48, { fit: [width, 44], align: "center", valign: "bottom" });
    } catch {
      // As for the logo.
    }
  }
  doc.moveTo(x, y).lineTo(x + width, y).lineWidth(0.8).strokeColor(MUTED).stroke();
  if (name) centred(doc, name, y + 6, bold, 12, INK, { x, width });
  if (title) centred(doc, title, y + 22, font, 10, MUTED, { x, width });
}

function qr(doc: Doc, style: Prepared, number: string, x: number, y: number, size: number) {
  if (!style.verifyUrl) return;
  const code = QRCode.create(style.verifyUrl(number), { errorCorrectionLevel: "M" });
  const n = code.modules.size;
  const cell = size / n;
  doc.save().fillColor(INK);
  for (let r = 0; r < n; r++) for (let col = 0; col < n; col++) if (code.modules.data[r * n + col]) doc.rect(x + col * cell, y + r * cell, cell + 0.15, cell + 0.15);
  doc.fill().restore();
}

function footerNumber(doc: Doc, style: Prepared, c: CertificateContent, y: number, font: FontName) {
  const w = wording(c);
  centred(doc, w.number, y, font, 8.5, MUTED);
  if (style.verifyUrl) centred(doc, t("verify", { url: style.verifyUrl(c.number) }), y + 11, font, 8.5, MUTED);
}

// ---- the designs ----------------------------------------------------------------

/** Classic: a double border, serif type and the name in script. */
function classic(doc: Doc, c: CertificateContent, style: Prepared) {
  const w = wording(c);
  const a = style.accent;
  doc.rect(0, 0, W, H).fill("#fffdf8");
  doc.rect(22, 22, W - 44, H - 44).lineWidth(5).strokeColor(a).stroke();
  doc.rect(32, 32, W - 64, H - 64).lineWidth(1).strokeColor(a).stroke();
  for (const [x, y] of [
    [32, 32],
    [W - 32, 32],
    [32, H - 32],
    [W - 32, H - 32],
  ] as const) {
    doc.save().translate(x, y).rotate(45).rect(-5, -5, 10, 10).fill(a).restore();
  }
  logo(doc, style, W / 2 - 90, 52, 180, 62);
  centred(doc, style.organisation, 122, "serif", 14, MUTED, { spacing: 1 });
  centred(doc, w.heading.toUpperCase(), 150, "serifBold", 30, a, { spacing: 4 });
  centred(doc, w.presented, 205, "serifItalic", 15, MUTED);
  centred(doc, c.name, 228, "script", 54, INK);
  doc.moveTo(W / 2 - 200, 296).lineTo(W / 2 + 200, 296).lineWidth(0.8).strokeColor(a).stroke();
  centred(doc, w.what, 312, "serif", 19, INK);
  centred(doc, w.when, 340, "serifItalic", 15, MUTED);
  signature(doc, style, 110, 470, 200, "serif", "serifBold");
  qr(doc, style, c.number, W - 170, 410, 70);
  footerNumber(doc, style, c, 530, "serif");
}

/** Modern: a band of colour down the left, sans-serif type and the hours stand out. */
function modern(doc: Doc, c: CertificateContent, style: Prepared) {
  const w = wording(c);
  const a = style.accent;
  const band = 210;
  doc.rect(0, 0, W, H).fill("#ffffff");
  doc.rect(0, 0, band, H).fill(a);
  // A word to a line, sized so the longest fits the band.
  const words = w.heading.toUpperCase().split(" ");
  let headingSize = 30;
  doc.font("sansBold");
  while (headingSize > 12 && Math.max(...words.map((word) => doc.fontSize(headingSize).widthOfString(word, { characterSpacing: 2 }))) > band - 50) headingSize -= 1;
  doc.fontSize(headingSize).fillColor("#ffffff").text(words.join("\n"), 30, 70, { width: band - 40, characterSpacing: 2, lineGap: 2 });
  doc.font("sansBold").fontSize(48).fillColor("#ffffff").text(String(hoursOf(c.minutes)), 30, H - 190, { width: band - 50, lineBreak: false });
  doc.font("sans").fontSize(14).fillColor("#ffffff").text(t("hoursLabel", { hours: hoursOf(c.minutes) }), 30, H - 132, { width: band - 50 });
  if (c.kind === "programme") doc.font("sans").fontSize(14).fillColor("#ffffff").text(t("sessionsLabel", { sessions: c.sessions ?? 0 }), 30, H - 112, { width: band - 50 });
  const x = band + 50;
  const width = W - x - 50;
  logo(doc, style, W - 230, 40, 180, 60, "right");
  doc.font("sans").fontSize(13).fillColor(MUTED).text(style.organisation, x, 60, { width: width - 200, lineBreak: false, ellipsis: true });
  doc.font("sans").fontSize(15).fillColor(MUTED).text(w.presented, x, 170, { width });
  doc.font("sansBold").fontSize(40).fillColor(INK);
  let size = 40;
  while (size > 14 && doc.fontSize(size).widthOfString(c.name) > width) size -= 1;
  doc.fontSize(size).text(c.name, x, 195, { width, lineBreak: false });
  doc.rect(x, 252, 70, 4).fill(a);
  doc.font("sans").fontSize(17).fillColor(INK).text(w.what, x, 275, { width });
  doc.font("sansLight").fontSize(15).fillColor(MUTED).text(w.when, x, doc.y + 6, { width });
  signature(doc, style, x, 470, 200, "sans", "sansBold");
  qr(doc, style, c.number, W - 130, 420, 70);
  doc.font("sans").fontSize(8.5).fillColor(MUTED).text(w.number, x, 530, { width });
  if (style.verifyUrl) doc.text(t("verify", { url: style.verifyUrl(c.number) }), x, 541, { width });
}

/** Minimal: plain and centred, a thin rule of colour, lots of white space. */
function minimal(doc: Doc, c: CertificateContent, style: Prepared) {
  const w = wording(c);
  const a = style.accent;
  doc.rect(0, 0, W, H).fill("#ffffff");
  doc.rect(0, 0, W, 8).fill(a);
  logo(doc, style, W / 2 - 60, 50, 120, 44);
  centred(doc, w.heading, 130, "sansLight", 26, INK, { spacing: 1 });
  doc.rect(W / 2 - 20, 170, 40, 2).fill(a);
  centred(doc, w.presented, 200, "sansLight", 13, MUTED);
  centred(doc, c.name, 222, "sans", 38, INK);
  centred(doc, w.what, 290, "sans", 16, INK);
  centred(doc, w.when, 316, "sansLight", 14, MUTED);
  centred(doc, style.organisation, 352, "sansLight", 12, MUTED);
  signature(doc, style, W / 2 - 100, 470, 200, "sansLight", "sans");
  qr(doc, style, c.number, W - 110, H - 110, 60);
  footerNumber(doc, style, c, 535, "sansLight");
}

/** CRT-10: what a design looks like, with sample text, for admins choosing one. */
export const SAMPLE: CertificateContent = {
  number: "SAMPLE-0000-0000",
  name: "Amina Yusuf",
  kind: "event",
  activity: "Saturday food distribution",
  from: "2026-11-28",
  to: "2026-11-28",
  minutes: 180,
};
