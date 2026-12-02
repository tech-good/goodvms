import { randomBytes } from "node:crypto";
import { readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { z } from "zod";

// The key file (ENC-5): generated at install, kept outside the database and
// the repository, readable only by the app's user. It holds the
// key-encryption key ring and the blind-index key. Backups get their own
// key in M5; its private half is never stored on the server.

const KEY_BYTES = 32;

const key = z
  .string()
  .refine((s) => Buffer.from(s, "base64url").length === KEY_BYTES, "must be a 256-bit key in base64url");

const keyFileSchema = z.object({
  format: z.literal("goodvms-keys"),
  version: z.literal(1),
  createdAt: z.string(),
  keyEncryptionKeys: z
    .array(z.object({ version: z.number().int().positive(), key }))
    .min(1)
    .refine((ks) => new Set(ks.map((k) => k.version)).size === ks.length, "key versions must be unique"),
  blindIndexKey: key,
  /** OPS-3: the public half of the backup key. The private half is never stored on the server. */
  backupRecipient: z.string().regex(/^age1[a-z0-9]{58}$/, "must be an age X25519 recipient").optional(),
});

export type KeyFile = z.infer<typeof keyFileSchema>;

export type KeyRing = {
  /** The newest key-encryption key version, used for every new wrap. */
  currentKekVersion: number;
  keyEncryptionKeys: ReadonlyMap<number, Buffer>;
  blindIndexKey: Buffer;
  backupRecipient?: string;
};

export class KeyFileError extends Error {
  name = "KeyFileError";
}

export function generateKeyFile(now = new Date()): KeyFile {
  return {
    format: "goodvms-keys",
    version: 1,
    createdAt: now.toISOString(),
    keyEncryptionKeys: [{ version: 1, key: randomBytes(KEY_BYTES).toString("base64url") }],
    blindIndexKey: randomBytes(KEY_BYTES).toString("base64url"),
  };
}

export function parseKeyFile(json: string): KeyRing {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    throw new KeyFileError("The key file isn't valid JSON.");
  }
  const parsed = keyFileSchema.safeParse(data);
  if (!parsed.success) {
    // Name the fields at fault, never their values.
    const fields = parsed.error.issues.map((i) => i.path.join(".") || "(root)");
    throw new KeyFileError(`The key file is malformed: ${[...new Set(fields)].join(", ")}.`);
  }
  const keyEncryptionKeys = new Map(
    parsed.data.keyEncryptionKeys.map((k) => [k.version, Buffer.from(k.key, "base64url")]),
  );
  return {
    currentKekVersion: Math.max(...keyEncryptionKeys.keys()),
    keyEncryptionKeys,
    blindIndexKey: Buffer.from(parsed.data.blindIndexKey, "base64url"),
    backupRecipient: parsed.data.backupRecipient,
  };
}

/** Refuses a key file that other users on the server can read or write. */
export function loadKeyRing(path: string): KeyRing {
  let mode: number;
  try {
    mode = statSync(path).mode;
  } catch {
    throw new KeyFileError(`No key file at ${path}. Set VMS_KEY_FILE, or run the install.`);
  }
  if (process.platform !== "win32" && (mode & 0o077) !== 0) {
    throw new KeyFileError(
      `The key file ${path} can be read by other users (mode ${(mode & 0o777).toString(8)}). Run: chmod 400 ${path}`,
    );
  }
  return parseKeyFile(readFileSync(path, "utf8"));
}

/**
 * OPS-3: a backup key pair. The recipient (public) goes in the key file;
 * the identity (private) is shown once and kept off the server, so a
 * stolen server can't read its own backups. X25519, so the standard age
 * tool can decrypt too.
 */
export async function generateBackupKey(): Promise<{ identity: string; recipient: string }> {
  const { generateX25519Identity, identityToRecipient } = await import("age-encryption");
  const identity = await generateX25519Identity();
  return { identity, recipient: await identityToRecipient(identity) };
}

/** Writes a new key file, readable only by its owner. Never overwrites one. */
export function writeKeyFile(path: string, file: KeyFile): void {
  writeFileSync(path, JSON.stringify(file, null, 2) + "\n", { flag: "wx", mode: 0o400 });
}

/** Adds a backup recipient to an existing key file, for installations made before backups. */
export function addBackupRecipient(path: string, recipient: string): void {
  const file = JSON.parse(readFileSync(path, "utf8")) as KeyFile;
  if (file.backupRecipient) throw new KeyFileError("The key file already has a backup key.");
  const next = { ...file, backupRecipient: recipient };
  keyFileSchema.parse(next);
  const temp = `${path}.new`;
  writeFileSync(temp, JSON.stringify(next, null, 2) + "\n", { flag: "wx", mode: 0o400 });
  renameSync(temp, path);
}

let cached: KeyRing | undefined;

/** The installation's key ring, read once from VMS_KEY_FILE. */
export function getKeyRing(): KeyRing {
  cached ??= loadKeyRing(process.env.VMS_KEY_FILE ?? "/etc/vms/keys.json");
  return cached;
}
