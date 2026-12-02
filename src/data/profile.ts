import { z } from "zod";
import type { FieldSetting, OptionalField, ProfileFields } from "./schema";

// Profile fields (VOL-4) and their validation, shaped by the
// organisation's settings: each optional field is off, optional or
// required. There is no field for national ID numbers (VOL-5).

export type EmergencyContact = { name: string; phone: string };

export type ProfileValues = {
  fullName: string;
  preferredName?: string;
  phone?: string;
  address?: string;
  dateOfBirth?: string;
  emergencyContacts?: EmergencyContact[];
  healthNotes?: string;
  languagesSpoken?: string[];
  skills?: string[];
  availability?: string;
};

/** International format, E.164: a plus sign and up to 15 digits. */
export function normalisePhone(input: string): string | null {
  // "+44 (0)20..." writes the national trunk prefix, which isn't dialled
  // from abroad.
  const digits = input.replace(/\(0\)/g, "").replace(/[\s().-]/g, "");
  return /^\+[1-9]\d{6,14}$/.test(digits) ? digits : null;
}

export function ageOn(dateOfBirth: string, today = new Date()): number {
  const [y, m, d] = dateOfBirth.split("-").map(Number) as [number, number, number];
  let age = today.getUTCFullYear() - y;
  if (today.getUTCMonth() + 1 < m || (today.getUTCMonth() + 1 === m && today.getUTCDate() < d)) age--;
  return age;
}

const blankToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);
const text = (max: number) => z.preprocess(blankToUndefined, z.string().trim().max(max).optional());

const dateOfBirth = z.preprocess(
  blankToUndefined,
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use the date picker, or the form YYYY-MM-DD.")
    .refine((s) => {
      const d = new Date(s + "T00:00:00Z");
      return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(s) && d < new Date() && ageOn(s) <= 120;
    }, "Enter a real date of birth.")
    .optional(),
);

const phone = z.preprocess(
  blankToUndefined,
  z
    .string()
    .transform((s, ctx) => normalisePhone(s) ?? (ctx.addIssue({ code: "custom", message: "Enter the number with its country code, such as +65 8123 4567." }), z.NEVER))
    .optional(),
);

/** Turns form data into a profile, checked against the organisation's field settings. */
export function profileSchema(fields: ProfileFields, skillTags: string[]) {
  const on = (f: OptionalField) => fields[f] !== "off";
  const list = (max: number, each: number) =>
    z.preprocess(
      (v) => (typeof v === "string" ? v.split(",").map((s) => s.trim()).filter(Boolean) : v),
      z.array(z.string().max(each)).max(max).optional(),
    );

  return z
    .object({
      fullName: z.string().trim().min(1, "Enter your full name.").max(200),
      preferredName: text(100),
      phone,
      address: text(500),
      dateOfBirth,
      ec1Name: text(200),
      ec1Phone: phone,
      ec2Name: text(200),
      ec2Phone: phone,
      healthNotes: text(2000),
      languagesSpoken: list(10, 40),
      skills: z.preprocess((v) => (typeof v === "string" ? [v] : v), z.array(z.enum(skillTags.length ? (skillTags as [string, ...string[]]) : ["-"])).optional()),
      availability: text(200),
    })
    .superRefine((v, ctx) => {
      const contacts = [
        [v.ec1Name, v.ec1Phone, "ec1"],
        [v.ec2Name, v.ec2Phone, "ec2"],
      ] as const;
      for (const [name, number, prefix] of contacts) {
        if (Boolean(name) !== Boolean(number)) {
          ctx.addIssue({ code: "custom", path: [name ? `${prefix}Phone` : `${prefix}Name`], message: "Give both a name and a phone number." });
        }
      }
      const required: [OptionalField, unknown, string][] = [
        ["preferredName", v.preferredName, "preferredName"],
        ["phone", v.phone, "phone"],
        ["address", v.address, "address"],
        ["dateOfBirth", v.dateOfBirth, "dateOfBirth"],
        ["emergencyContacts", v.ec1Name, "ec1Name"],
        ["healthNotes", v.healthNotes, "healthNotes"],
        ["languagesSpoken", v.languagesSpoken?.length, "languagesSpoken"],
        ["skills", v.skills?.length, "skills"],
        ["availability", v.availability, "availability"],
      ];
      for (const [field, value, path] of required) {
        if (fields[field] === "required" && !value) ctx.addIssue({ code: "custom", path: [path], message: "This is required." });
      }
    })
    .transform((v): ProfileValues => {
      const contacts = [
        v.ec1Name && v.ec1Phone ? { name: v.ec1Name, phone: v.ec1Phone } : null,
        v.ec2Name && v.ec2Phone ? { name: v.ec2Name, phone: v.ec2Phone } : null,
      ].filter((c): c is EmergencyContact => c !== null);
      // Fields the organisation has turned off are never stored.
      return {
        fullName: v.fullName,
        preferredName: on("preferredName") ? v.preferredName : undefined,
        phone: on("phone") ? v.phone : undefined,
        address: on("address") ? v.address : undefined,
        dateOfBirth: on("dateOfBirth") ? v.dateOfBirth : undefined,
        emergencyContacts: on("emergencyContacts") ? contacts : undefined,
        healthNotes: on("healthNotes") ? v.healthNotes : undefined,
        languagesSpoken: on("languagesSpoken") ? v.languagesSpoken : undefined,
        skills: on("skills") ? v.skills : undefined,
        availability: on("availability") ? v.availability : undefined,
      };
    });
}

/**
 * VOL-14: the fields the organisation requires that a profile lacks, as
 * when a field becomes required after people signed up. Emergency
 * contacts count once.
 */
export function missingRequired(
  fields: ProfileFields,
  p: { preferredName: string | null; phone: string | null; address: string | null; dateOfBirth: string | null; emergencyContacts: EmergencyContact[]; healthNotes: string | null; languagesSpoken: string[]; skills: string[]; availability: string | null },
): OptionalField[] {
  const has: Record<OptionalField, boolean> = {
    preferredName: Boolean(p.preferredName),
    phone: Boolean(p.phone),
    address: Boolean(p.address),
    dateOfBirth: Boolean(p.dateOfBirth),
    emergencyContacts: p.emergencyContacts.length > 0,
    healthNotes: Boolean(p.healthNotes),
    languagesSpoken: p.languagesSpoken.length > 0,
    skills: p.skills.length > 0,
    availability: Boolean(p.availability),
  };
  return (Object.keys(has) as OptionalField[]).filter((f) => fields[f] === "required" && !has[f]);
}

export function fieldIsOn(setting: FieldSetting) {
  return setting !== "off";
}
