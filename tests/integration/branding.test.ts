import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, test } from "vitest";
import type { Caller } from "@/access/roles";
import sharp from "sharp";
import { removeLogo, removePhoto, setLogo, setPhoto, updateBranding } from "@/data/branding";
import { MAX_PHOTO_BYTES } from "@/domain/brand";
import { addRole, createEvent, listPortalEvents, PAGE_SIZE } from "@/data/events";
import { auditLog, brandLogo, brandPhotos, settings } from "@/data/schema";
import { getSettings, updateSettings } from "@/data/settings";
import { signUpVolunteer } from "@/data/volunteers";
import { owner, reset, testKeys } from "./env";
import { ORIGIN, app, publishTestNotice, system } from "./helpers";

const keys = testKeys();
const admin: Caller = { kind: "person", personId: crypto.randomUUID(), role: "admin", steppedUpAt: new Date() };
const staff: Caller = { kind: "person", personId: crypto.randomUUID(), role: "staff", steppedUpAt: new Date() };
const as = (caller: Caller) => ({ caller, db: app.db, keys });
/** A real image: icons are made from the logo, so the bytes must decode. */
let png: Uint8Array;

beforeEach(async () => {
  png ??= new Uint8Array(await sharp({ create: { width: 120, height: 40, channels: 4, background: "#1f6f5cff" } }).png().toBuffer());
  await reset();
  await owner.db.execute(sql`DELETE FROM brand_logo`);
  await owner.db.execute(sql`DELETE FROM brand_photos`);
  await owner.db.execute(sql`UPDATE settings SET welcome_text = '', footer_contact = '', accent_colour = ''`);
});
afterAll(() => app.pool.end());

describe("BRD-1, BRD-2, BRD-3, BRD-5, BRD-7, BRD-8: branding", () => {
  test("BRD-1: admins set the welcome text, footer and accent; staff can't", async () => {
    expect(await updateBranding(as(admin), { welcomeText: "Help us feed the harbour.", footerContact: "hello@harbour.example", accentColour: "#1F6F5C" })).toBeNull();
    const [row] = await app.db.select().from(settings);
    expect(row).toMatchObject({ welcomeText: "Help us feed the harbour.", footerContact: "hello@harbour.example", accentColour: "#1f6f5c" });
    await expect(updateBranding(as(staff), { accentColour: "#1f6f5c" })).rejects.toThrow("permission");
  });

  test("BRD-2: a colour too light to read is refused", async () => {
    expect(await updateBranding(as(admin), { accentColour: "#a0e0d0" })).toEqual({ accent: "on-paper" });
    const [row] = await app.db.select().from(settings);
    expect(row!.accentColour).toBe("");
  });

  test("BRD-1, BRD-3: logos are PNG, JPEG or WebP up to 1 MB; SVG is refused", async () => {
    expect(await setLogo(as(admin), png)).toBeNull();
    expect(await setLogo(as(admin), new TextEncoder().encode("<svg><script>alert(1)</script></svg>"))).toBe("type");
    const big = new Uint8Array(1024 * 1024 + 1);
    big.set(png);
    expect(await setLogo(as(admin), big)).toBe("too-big");
    // PNG's signature, but not an image.
    expect(await setLogo(as(admin), png.slice(0, 11))).toBe("type");
    const [row] = (await app.db.execute<{ type: string; n: number }>(sql`SELECT content_type AS type, octet_length(data) AS n FROM brand_logo`)).rows;
    expect(row).toEqual({ type: "image/png", n: png.length });
    await removeLogo(as(admin));
    expect((await app.db.execute(sql`SELECT 1 FROM brand_logo`)).rows).toEqual([]);
  });

  test("BRD-8: the site's icons are made from the logo, square PNGs of 32 and 180 pixels", async () => {
    expect(await setLogo(as(admin), png)).toBeNull();
    const [row] = await app.db.select().from(brandLogo);
    for (const [icon, size] of [[row!.icon32!, 32], [row!.icon180!, 180]] as const) {
      expect(await sharp(icon).metadata()).toMatchObject({ format: "png", width: size, height: size });
    }
  });

  test("BRD-7, PUB-18: admins add social links, https only, and choose the map service", async () => {
    expect(await updateBranding(as(admin), { mapService: "google", social_website: "https://harbour.example/", social_instagram: "https://www.instagram.com/harbour", social_facebook: "" })).toBeNull();
    const [row] = await app.db.select({ links: settings.socialLinks, map: settings.mapService }).from(settings);
    expect(row).toEqual({ links: { website: "https://harbour.example/", instagram: "https://www.instagram.com/harbour" }, map: "google" });
    for (const bad of ["http://harbour.example", "javascript:alert(1)", "harbour.example", "https://user:pw@harbour.example"]) {
      await expect(updateBranding(as(admin), { social_website: bad })).rejects.toThrow("https://");
    }
    await expect(updateBranding(as(admin), { mapService: "bing" as never })).rejects.toThrow();
  });

  test("BRD-5: admins replace the home page's photos, which are re-encoded without their metadata; staff can't", async () => {
    // A phone photo: a JPEG with its location and camera in the metadata.
    const upload = await sharp({ create: { width: 2400, height: 1600, channels: 3, background: "#2a7" } })
      .jpeg()
      .withExif({ IFD0: { Make: "PhoneCo", Model: "Phone 9" }, IFD3: { GPSLatitudeRef: "N", GPSLatitude: "1/1 17/1 0/1", GPSLongitudeRef: "E", GPSLongitude: "103/1 51/1 0/1" } })
      .toBuffer();
    expect((await sharp(upload).metadata()).exif).toBeDefined();

    expect(await setPhoto(as(admin), 2, upload, "  Volunteers sorting food parcels  ")).toBeNull();
    const rows = await app.db.select().from(brandPhotos);
    expect(rows.map((p) => [p.slot, p.alt])).toEqual([[2, "Volunteers sorting food parcels"]]);
    const { large, small } = rows[0]!;
    const [l, sm] = [await sharp(large).metadata(), await sharp(small).metadata()];
    expect([l.format, l.width, l.height, sm.format, sm.width]).toEqual(["webp", 1920, 1280, "webp", 960]);
    expect([l.exif, l.icc, l.xmp, sm.exif]).toEqual([undefined, undefined, undefined, undefined]);
    expect(large.includes(Buffer.from("PhoneCo"))).toBe(false);

    await expect(setPhoto(as(staff), 1, upload, "A photo")).rejects.toThrow("permission");
    await removePhoto(as(admin), 2);
    expect(await app.db.select().from(brandPhotos)).toEqual([]);
    const actions = (await app.db.select({ a: auditLog.action, id: auditLog.subjectId }).from(auditLog)).map((r) => `${r.a} ${r.id}`);
    expect(actions).toEqual(["branding.photo 2", "branding.photo-removed 2"]);
  });

  test("BRD-3, BRD-5: photos need a description, and SVG, oversized or broken images are refused", async () => {
    const jpeg = await sharp({ create: { width: 40, height: 30, channels: 3, background: "#fff" } }).jpeg().toBuffer();
    expect(await setPhoto(as(admin), 1, jpeg, "   ")).toBe("alt");
    expect(await setPhoto(as(admin), 1, jpeg, "x".repeat(201))).toBe("alt");
    expect(await setPhoto(as(admin), 1, new TextEncoder().encode("<svg><script>alert(1)</script></svg>"), "A drawing")).toBe("type");
    expect(await setPhoto(as(admin), 1, jpeg.subarray(0, 20), "Half a photo")).toBe("unreadable");
    const big = new Uint8Array(MAX_PHOTO_BYTES + 1);
    big.set(jpeg);
    expect(await setPhoto(as(admin), 1, big, "A big photo")).toBe("too-big");
    await expect(setPhoto(as(admin), 4, jpeg, "A fourth photo")).rejects.toThrow();
    expect((await app.db.execute(sql`SELECT 1 FROM brand_photos`)).rows).toEqual([]);
  });

  test("AUD-2: branding changes are logged, but don't alert as security settings would", async () => {
    await updateBranding(as(admin), { welcomeText: "Hello" });
    const s = await getSettings({ caller: system, db: app.db });
    await updateSettings(as(admin), { ...s, organisationName: "Harbour" });
    await updateSettings(as(admin), { ...s, organisationName: "Harbour", sessionIdleMinutes: 20 });
    const actions = (await app.db.select({ a: auditLog.action }).from(auditLog)).map((r) => r.a);
    expect(actions).toEqual(["branding.update", "settings.update.general", "settings.update"]);
  });
});

describe("PRV-3: the guardian-consent age", () => {
  test("PRV-3: admins set the age, between 13 and 21, and sign-up follows it", async () => {
    await publishTestNotice(keys);
    const s = await getSettings({ caller: system, db: app.db });
    await updateSettings(as(admin), { ...s, guardianConsentAge: 18, profileFields: { ...s.profileFields, dateOfBirth: "required" } });
    const seventeen = new Date();
    seventeen.setUTCFullYear(seventeen.getUTCFullYear() - 17);
    const attempt = (dateOfBirth: string) =>
      signUpVolunteer({ db: app.db, keys, origin: ORIGIN }, { email: "sam@example.org", profile: { fullName: "Sam", dateOfBirth }, noticeVersion: 1, olderThanConsentAge: true });
    expect(await attempt(seventeen.toISOString().slice(0, 10))).toBe("under-age");
    await expect(updateSettings(as(admin), { ...s, guardianConsentAge: 12 })).rejects.toThrow();
    await expect(updateSettings(as(admin), { ...s, guardianConsentAge: 22 })).rejects.toThrow();
    expect((await app.db.select({ age: settings.guardianConsentAge }).from(settings).where(eq(settings.id, 1)))[0]!.age).toBe(18);
  });
});

describe("ACC-5: lists come in pages", () => {
  test("ACC-5: the portal lists at most a page of events at a time, and says when there are more", async () => {
    expect(PAGE_SIZE).toBeLessThanOrEqual(100);
    for (let i = 0; i < PAGE_SIZE + 3; i++) {
      const id = await createEvent(as(staff), { title: `Event ${i}`, description: "x", date: new Date(Date.now() + (i + 2) * 86_400_000).toISOString().slice(0, 10), startTime: "09:00", endTime: "10:00", location: "Here", tags: "", visibility: "public" });
      if (i === 0) await addRole(as(staff), id, { name: "R", capacity: 1 });
    }
    const first = await listPortalEvents({ caller: { kind: "anonymous" }, db: app.db });
    expect(first.events).toHaveLength(PAGE_SIZE);
    expect(first.hasMore).toBe(true);
    const second = await listPortalEvents({ caller: { kind: "anonymous" }, db: app.db }, { page: 2 });
    expect(second.events).toHaveLength(3);
    expect(second.hasMore).toBe(false);
  });
});
