import { describe, expect, test } from "vitest";
import { ageOn, missingRequired, normalisePhone, profileSchema } from "@/data/profile";
import { DEFAULT_PROFILE_FIELDS } from "@/data/schema";

const all = Object.fromEntries(Object.keys(DEFAULT_PROFILE_FIELDS).map((k) => [k, "optional"])) as typeof DEFAULT_PROFILE_FIELDS;

describe("VOL-4: profile fields", () => {
  test("VOL-4: phone numbers are stored in E.164", () => {
    expect(normalisePhone("+65 8123 4567")).toBe("+6581234567");
    expect(normalisePhone("+44 (0)7700-900123")).toBe("+447700900123");
    expect(normalisePhone("+44 7700-900123")).toBe("+447700900123");
    expect(normalisePhone("81234567")).toBeNull();
  });

  test("VOL-4: emergency contacts need both a name and a number", () => {
    const r = profileSchema(all, []).safeParse({ fullName: "A", ec1Name: "Tunde" });
    expect(r.success).toBe(false);
    const ok = profileSchema(all, []).parse({ fullName: "A", ec1Name: "Tunde", ec1Phone: "+447700900456" });
    expect(ok.emergencyContacts).toEqual([{ name: "Tunde", phone: "+447700900456" }]);
  });

  test("VOL-4: skills come only from the organisation's tags; languages from a list", () => {
    const schema = profileSchema(all, ["Driving", "Cooking"]);
    expect(schema.safeParse({ fullName: "A", skills: ["Hacking"] }).success).toBe(false);
    expect(schema.parse({ fullName: "A", skills: "Cooking", languagesSpoken: "English, Malay" })).toMatchObject({
      skills: ["Cooking"],
      languagesSpoken: ["English", "Malay"],
    });
  });

  test("VOL-4: fields turned off are dropped, whatever is sent", () => {
    const v = profileSchema(DEFAULT_PROFILE_FIELDS, []).parse({ fullName: "A", healthNotes: "secret", address: "x" });
    expect(v.healthNotes).toBeUndefined();
    expect(v.address).toBeUndefined();
  });

  test("VOL-13: availability is free text, off by default, and can be required", () => {
    expect(DEFAULT_PROFILE_FIELDS.availability).toBe("off");
    expect(profileSchema(DEFAULT_PROFILE_FIELDS, []).parse({ fullName: "A", availability: "Saturdays" }).availability).toBeUndefined();
    expect(profileSchema(all, []).parse({ fullName: "A", availability: "  Saturday mornings " }).availability).toBe("Saturday mornings");
    expect(profileSchema({ ...all, availability: "required" }, []).safeParse({ fullName: "A" }).success).toBe(false);
    expect(profileSchema(all, []).safeParse({ fullName: "A", availability: "x".repeat(201) }).success).toBe(false);
  });

  test("VOL-14: a profile lacks the fields that are now required and empty, and only those", () => {
    const person = { preferredName: null, phone: "+6581234567", address: null, dateOfBirth: null, emergencyContacts: [], healthNotes: null, languagesSpoken: [], skills: [], availability: null };
    expect(missingRequired(DEFAULT_PROFILE_FIELDS, person)).toEqual([]);
    expect(missingRequired({ ...DEFAULT_PROFILE_FIELDS, phone: "required", availability: "required", emergencyContacts: "required", address: "optional" }, person)).toEqual(["emergencyContacts", "availability"]);
  });

  test("VOL-5: there is no field for national ID numbers", () => {
    expect(Object.keys(DEFAULT_PROFILE_FIELDS).join(" ")).not.toMatch(/id|passport|nric|ssn|national/i);
  });

  test("VOL-9: ages are counted from the date of birth", () => {
    expect(ageOn("2010-06-15", new Date("2026-06-14T12:00:00Z"))).toBe(15);
    expect(ageOn("2010-06-15", new Date("2026-06-15T12:00:00Z"))).toBe(16);
  });
});
