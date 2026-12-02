import { readFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { afterAll, beforeEach, describe, expect, test } from "vitest";
import type { Caller } from "@/access/roles";
import { createEvent, type EventInput } from "@/data/events";
import { listingPhotoBytes, listingPhotoInfo, removeListingPhoto, setListingPhoto } from "@/data/listing-photos";
import { createProgramme, type ProgrammeInput } from "@/data/programmes";
import { reset, testKeys } from "./env";
import { app } from "./helpers";

const keys = testKeys();
const staff: Caller = { kind: "person", personId: crypto.randomUUID(), role: "staff", steppedUpAt: new Date() };
const viewer: Caller = { kind: "person", personId: crypto.randomUUID(), role: "viewer", steppedUpAt: new Date() };
const visitor: Caller = { kind: "anonymous" };
const as = (caller: Caller) => ({ caller, db: app.db, keys });
const soon = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
const base: EventInput = { title: "Food drive", description: "Sort donations.", date: soon, startTime: "09:00", endTime: "12:00", location: "Hall", tags: "", visibility: "public" };
const photo = readFileSync(path.resolve(__dirname, "../../data/demo-photos/beach-clean-up.jpg"));

beforeEach(reset);
afterAll(() => app.pool.end());

describe("EVT-5, PRG-8: a photo for an event or programme", () => {
  test("EVT-5: staff add a photo with a description; it's re-encoded as WebP without metadata, replaced, and removed", async () => {
    const id = await createEvent(as(staff), base);
    // A JPEG carrying a location, as phones write it.
    const withGps = await sharp(photo).withExif({ IFD3: { GPSLatitudeRef: "N", GPSLatitude: "1/1 17/1 0/1" } }).jpeg().toBuffer();
    expect(await setListingPhoto(as(staff), { eventId: id }, withGps, "Two volunteers on a beach")).toBeNull();
    const info = await listingPhotoInfo({ db: app.db }, { eventId: id });
    expect(info).toMatchObject({ alt: "Two volunteers on a beach" });
    const large = await listingPhotoBytes({ caller: visitor, db: app.db }, "events", id, "large");
    const meta = await sharp(large!.data).metadata();
    expect(meta.format).toBe("webp");
    expect(meta.exif).toBeUndefined();
    const small = await listingPhotoBytes({ caller: visitor, db: app.db }, "events", id, "small");
    expect((await sharp(small!.data).metadata()).width).toBeLessThanOrEqual(960);

    expect(await setListingPhoto(as(staff), { eventId: id }, photo, "Another description")).toBeNull();
    expect((await listingPhotoInfo({ db: app.db }, { eventId: id }))!.alt).toBe("Another description");
    await removeListingPhoto(as(staff), { eventId: id });
    expect(await listingPhotoInfo({ db: app.db }, { eventId: id })).toBeNull();
  });

  test("EVT-5: a description is needed, files are checked by what they contain, and viewers can't change photos", async () => {
    const id = await createEvent(as(staff), base);
    expect(await setListingPhoto(as(staff), { eventId: id }, photo, "  ")).toBe("alt");
    expect(await setListingPhoto(as(staff), { eventId: id }, Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"), "An SVG")).toBe("type");
    expect(await setListingPhoto(as(staff), { eventId: crypto.randomUUID() }, photo, "Nothing")).toBe("not-found");
    await expect(setListingPhoto(as(viewer), { eventId: id }, photo, "A photo")).rejects.toThrow("permission");
  });

  test("EVT-5, PUB-13: a volunteers-only event's photo is only for signed-in people", async () => {
    const id = await createEvent(as(staff), { ...base, visibility: "volunteers" });
    await setListingPhoto(as(staff), { eventId: id }, photo, "A photo");
    expect(await listingPhotoBytes({ caller: visitor, db: app.db }, "events", id, "large")).toBeNull();
    expect(await listingPhotoBytes({ caller: staff, db: app.db }, "events", id, "large")).not.toBeNull();
  });

  test("PRG-8: a programme has its photo too", async () => {
    const day = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const programme: ProgrammeInput = { title: "Befriending", description: "Visits.", location: "Home", tags: "", visibility: "public", memberLimit: "", startDate: day, startTime: "10:00", endTime: "11:00", repeat: "once", interval: 1, days: [], ends: "until", until: "", count: undefined };
    const pid = await createProgramme(as(staff), programme);
    expect(await setListingPhoto(as(staff), { programmeId: pid }, photo, "A visit")).toBeNull();
    expect(await listingPhotoBytes({ caller: visitor, db: app.db }, "programmes", pid, "small")).not.toBeNull();
  });
});
