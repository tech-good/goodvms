import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { requirePermission } from "@/access/policies";
import { ForbiddenError } from "@/access/roles";
import { emailIndex } from "@/crypto/blind-index";
import { decryptField, decryptOptional, encryptField, encryptOptional, type DataKey } from "@/crypto/envelope";
import type { KeyRing } from "@/crypto/keys";
import { resolve, type DataContext } from "./context";
import type { Tx } from "./db";
import { createDataKey, loadDataKey } from "./keys";
import type { EmergencyContact, ProfileValues } from "./profile";
import { dataKeys, people } from "./schema";

// People, through the data access layer: every function checks the
// caller's permission itself (ACC-2), and personal fields are encrypted
// before they reach the database (ENC-1, ENC-2).

export const newPersonInput = z.object({
  kind: z.enum(["volunteer", "team"]),
  role: z.enum(["admin", "staff", "viewer", "volunteer"]),
  status: z.enum(["pending", "invited", "active"]).default("active"),
  email: z.email().max(254),
  fullName: z.string().trim().min(1).max(200),
  preferredName: z.string().trim().min(1).max(100).optional(),
});

export type NewPerson = z.input<typeof newPersonInput>;
type Row = typeof people.$inferSelect;

export type Person = {
  id: string;
  kind: Row["kind"];
  role: Row["role"];
  status: Row["status"];
  email: string;
  fullName: string;
  preferredName: string | null;
  phone: string | null;
  address: string | null;
  dateOfBirth: string | null;
  emergencyContacts: EmergencyContact[];
  healthNotes: string | null;
  languagesSpoken: string[];
  skills: string[];
  availability: string | null;
  createdAt: Date;
};

export const personRef = (column: string, rowId: string) => ({ table: "people", column, rowId });

/** The encrypted columns for a profile. Fields left out are cleared. */
export function encryptProfile(key: DataKey, id: string, v: Omit<ProfileValues, "fullName"> & { fullName?: string }) {
  const enc = (column: string, value: string | null | undefined) => encryptOptional(key, personRef(column, id), value);
  return {
    ...(v.fullName !== undefined ? { fullName: encryptField(key, personRef("full_name", id), v.fullName) } : {}),
    preferredName: enc("preferred_name", v.preferredName),
    phone: enc("phone", v.phone),
    address: enc("address", v.address),
    dateOfBirth: enc("date_of_birth", v.dateOfBirth),
    emergencyContacts: enc("emergency_contacts", v.emergencyContacts?.length ? JSON.stringify(v.emergencyContacts) : null),
    healthNotes: enc("health_notes", v.healthNotes),
    languagesSpoken: v.languagesSpoken ?? [],
    skills: v.skills ?? [],
    availability: enc("availability", v.availability),
  };
}

export function decryptPerson(key: DataKey, row: Row): Person {
  const dec = (column: string, value: string | null) => decryptOptional(key, personRef(column, row.id), value);
  const contacts = dec("emergency_contacts", row.emergencyContacts);
  return {
    id: row.id,
    kind: row.kind,
    role: row.role,
    status: row.status,
    email: decryptField(key, personRef("email", row.id), row.email),
    fullName: decryptField(key, personRef("full_name", row.id), row.fullName),
    preferredName: dec("preferred_name", row.preferredName),
    phone: dec("phone", row.phone),
    address: dec("address", row.address),
    dateOfBirth: dec("date_of_birth", row.dateOfBirth),
    emergencyContacts: contacts ? (JSON.parse(contacts) as EmergencyContact[]) : [],
    healthNotes: dec("health_notes", row.healthNotes),
    languagesSpoken: row.languagesSpoken,
    skills: row.skills,
    availability: dec("availability", row.availability),
    createdAt: row.createdAt,
  };
}

/** Inserts a person and their data key. The caller has already checked who may. */
export async function insertPerson(tx: Tx, keys: KeyRing, input: NewPerson, extra: Partial<ProfileValues> = {}) {
  const person = newPersonInput.parse(input);
  if ((person.kind === "volunteer") !== (person.role === "volunteer")) {
    throw new Error("Volunteers have the volunteer role; team members have a team role.");
  }
  const id = randomUUID();
  await tx.insert(people).values({
    id,
    kind: person.kind,
    role: person.role,
    status: person.status,
    // Placeholders, replaced below once the data key exists: the key's row
    // refers to the person's.
    email: "",
    emailIndex: emailIndex(keys, person.email),
    fullName: "",
  });
  const key = await createDataKey(tx, keys, id);
  await tx
    .update(people)
    .set({
      email: encryptField(key, personRef("email", id), person.email.trim()),
      ...encryptProfile(key, id, { ...extra, fullName: person.fullName, preferredName: person.preferredName ?? extra.preferredName }),
    })
    .where(eq(people.id, id));
  return { id, key };
}

export async function createPerson(ctx: DataContext, input: NewPerson): Promise<{ id: string }> {
  const { caller, db, keys } = resolve(ctx);
  requirePermission(caller, "people.create");
  const { id } = await db.transaction((tx) => insertPerson(tx, keys, input));
  return { id };
}

export async function getPerson(ctx: DataContext, id: string): Promise<Person | null> {
  const { caller, db, keys } = resolve(ctx);
  const isSelf = caller.kind === "person" && caller.personId === id;
  if (!isSelf) requirePermission(caller, "people.read");

  const [row] = await db.select().from(people).where(eq(people.id, id));
  if (!row) return null;
  return decryptPerson(await loadDataKey(db, keys, id), row);
}

/** For sign-in: only the system may look people up by email. */
export async function findPersonIdByEmail(ctx: DataContext, email: string): Promise<string | null> {
  const { caller, db, keys } = resolve(ctx);
  if (caller.kind !== "system") throw new ForbiddenError();
  const [row] = await db
    .select({ id: people.id })
    .from(people)
    .where(eq(people.emailIndex, emailIndex(keys, email)));
  return row?.id ?? null;
}

/**
 * Destroys the person's data key, then their row (ENC-6). Copies of their
 * data in old backups can no longer be decrypted. The screens use
 * eraseVolunteer and eraseOwnAccount in privacy.ts, which also log it.
 */
export async function erasePerson(ctx: DataContext, id: string): Promise<void> {
  const { caller, db } = resolve(ctx);
  requirePermission(caller, "people.erase");
  await db.transaction(async (tx) => {
    await tx.delete(dataKeys).where(eq(dataKeys.ownerId, id));
    await tx.delete(people).where(eq(people.id, id));
  });
}
