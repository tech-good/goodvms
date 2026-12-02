import { readFileSync } from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { hash, verify } from "@node-rs/argon2";

// Team passwords (AUTH-2): at least 8 characters, at most 64 accepted
// (we allow 128), no composition rules, and none from the bundled list of
// common breached passwords (data/README.md). Hashed with Argon2id at
// OWASP's minimum: 19 MiB, 2 iterations, parallelism 1.

export const MIN_PASSWORD = 8;
export const MAX_PASSWORD = 128;

const ARGON2ID = 2;
const OPTIONS = { algorithm: ARGON2ID, memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

let common: Set<string> | undefined;

function commonPasswords(): Set<string> {
  if (!common) {
    const file = path.join(process.env.VMS_DATA_DIR ?? path.join(process.cwd(), "data"), "common-passwords.txt.gz");
    common = new Set(gunzipSync(readFileSync(file)).toString("utf8").split("\n").filter(Boolean));
  }
  return common;
}

export type PasswordProblem = "too-short" | "too-long" | "common";

export function checkPassword(password: string, context: string[] = []): PasswordProblem | null {
  const length = [...password].length;
  if (length < MIN_PASSWORD) return "too-short";
  if (length > MAX_PASSWORD) return "too-long";
  const lower = password.toLowerCase();
  if (commonPasswords().has(lower)) return "common";
  // The person's own email or name, or the organisation's, are as guessable.
  if (context.some((c) => c.length >= 4 && lower.includes(c.toLowerCase()))) return "common";
  return null;
}

export function hashPassword(password: string): Promise<string> {
  return hash(password, OPTIONS);
}

// A real hash of a random password: checked when the account doesn't
// exist, so a wrong email takes as long to refuse as a wrong password.
const DUMMY = hash(crypto.randomUUID(), OPTIONS);

export async function verifyPassword(stored: string | null, password: string): Promise<boolean> {
  if (!stored) {
    await verify(await DUMMY, password).catch(() => false);
    return false;
  }
  return verify(stored, password).catch(() => false);
}
