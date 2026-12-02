import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { KeyRing } from "./keys";

// Envelope encryption (ENC-2, ENC-4).
//
// Every person has their own 256-bit data key. Their personal-data fields
// are encrypted with it; it is itself wrapped by the newest key-encryption
// key from the key ring. Both use AES-256-GCM with a fresh 96-bit nonce.
//
// Stored formats, each part base64url except the versions:
//   wrapped data key:  k1.<key-encryption key version>.<nonce>.<ciphertext+tag>
//   encrypted field:   f1.<data key version>.<nonce>.<ciphertext+tag>
//
// The additional authenticated data binds a value to where it belongs, so a
// value copied to another row or column fails to decrypt:
//   wrapped data key:  data_keys|<owner id>|<data key version>
//   encrypted field:   <table>|<column>|<row id>

const ALGORITHM = "aes-256-gcm";
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;

export type DataKey = {
  ownerId: string;
  version: number;
  key: Buffer;
};

/** Where an encrypted value lives: its table, column and row. */
export type FieldRef = {
  table: string;
  column: string;
  rowId: string;
};

/** Thrown for any value that can't be decrypted. Never carries the value. */
export class DecryptionError extends Error {
  name = "DecryptionError";
}

export function newDataKey(ownerId: string, version = 1): DataKey {
  return { ownerId, version, key: randomBytes(KEY_BYTES) };
}

export function wrapDataKey(ring: KeyRing, dataKey: DataKey): string {
  const kekVersion = ring.currentKekVersion;
  const kek = ring.keyEncryptionKeys.get(kekVersion)!;
  return format("k1", kekVersion, seal(kek, wrapAad(dataKey.ownerId, dataKey.version), dataKey.key));
}

export function unwrapDataKey(ring: KeyRing, ownerId: string, version: number, wrapped: string): DataKey {
  const { keyVersion, nonce, sealed } = parse("k1", wrapped);
  const kek = ring.keyEncryptionKeys.get(keyVersion);
  if (!kek) throw new DecryptionError(`Key-encryption key version ${keyVersion} isn't in the key file.`);
  const key = open(kek, wrapAad(ownerId, version), nonce, sealed);
  if (key.length !== KEY_BYTES) throw new DecryptionError("A data key has the wrong length.");
  return { ownerId, version, key };
}

/** The key-encryption key version a wrapped data key was made with. */
export function kekVersionOf(wrapped: string): number {
  return parse("k1", wrapped).keyVersion;
}

export function encryptField(dataKey: DataKey, ref: FieldRef, plaintext: string): string {
  return format("f1", dataKey.version, seal(dataKey.key, fieldAad(ref), Buffer.from(plaintext, "utf8")));
}

export function decryptField(dataKey: DataKey, ref: FieldRef, stored: string): string {
  const { keyVersion, nonce, sealed } = parse("f1", stored);
  if (keyVersion !== dataKey.version) {
    throw new DecryptionError(`${ref.table}.${ref.column} needs data key version ${keyVersion}.`);
  }
  return open(dataKey.key, fieldAad(ref), nonce, sealed).toString("utf8");
}

export function encryptOptional(dataKey: DataKey, ref: FieldRef, plaintext: string | null | undefined) {
  return plaintext == null ? null : encryptField(dataKey, ref, plaintext);
}

export function decryptOptional(dataKey: DataKey, ref: FieldRef, stored: string | null) {
  return stored == null ? null : decryptField(dataKey, ref, stored);
}

function wrapAad(ownerId: string, version: number) {
  return aad(["data_keys", ownerId, String(version)]);
}

function fieldAad(ref: FieldRef) {
  return aad([ref.table, ref.column, ref.rowId]);
}

function aad(parts: string[]) {
  for (const part of parts) {
    if (!part || part.includes("|")) throw new Error("Field references must be non-empty and contain no '|'.");
  }
  return Buffer.from(parts.join("|"), "utf8");
}

function seal(key: Buffer, additionalData: Buffer, plaintext: Buffer) {
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, nonce, { authTagLength: TAG_BYTES });
  cipher.setAAD(additionalData);
  const sealed = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
  return { nonce, sealed };
}

function open(key: Buffer, additionalData: Buffer, nonce: Buffer, sealed: Buffer) {
  try {
    const decipher = createDecipheriv(ALGORITHM, key, nonce, { authTagLength: TAG_BYTES });
    decipher.setAAD(additionalData);
    decipher.setAuthTag(sealed.subarray(sealed.length - TAG_BYTES));
    return Buffer.concat([decipher.update(sealed.subarray(0, sealed.length - TAG_BYTES)), decipher.final()]);
  } catch {
    throw new DecryptionError("A value failed to decrypt: wrong key, wrong place, or altered.");
  }
}

function format(prefix: string, keyVersion: number, { nonce, sealed }: { nonce: Buffer; sealed: Buffer }) {
  return [prefix, keyVersion, nonce.toString("base64url"), sealed.toString("base64url")].join(".");
}

function parse(prefix: string, stored: string) {
  const parts = stored.split(".");
  const [p, version, nonce, sealed] = parts;
  if (parts.length !== 4 || p !== prefix || !version || !/^[1-9][0-9]*$/.test(version)) {
    throw new DecryptionError(`Not a ${prefix} value.`);
  }
  const n = Buffer.from(nonce!, "base64url");
  const s = Buffer.from(sealed!, "base64url");
  if (n.length !== NONCE_BYTES || s.length < TAG_BYTES) throw new DecryptionError(`A ${prefix} value is truncated.`);
  return { keyVersion: Number(version), nonce: n, sealed: s };
}
