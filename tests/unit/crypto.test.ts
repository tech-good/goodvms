import { describe, expect, test } from "vitest";
import { emailIndex, normaliseEmail } from "@/crypto/blind-index";
import {
  DecryptionError,
  decryptField,
  encryptField,
  kekVersionOf,
  newDataKey,
  unwrapDataKey,
  wrapDataKey,
} from "@/crypto/envelope";
import { generateKeyFile, parseKeyFile, type KeyRing } from "@/crypto/keys";

const ring = (): KeyRing => parseKeyFile(JSON.stringify(generateKeyFile()));
const id = "5b0f4c2e-8a51-4d7e-9a43-0c2f3e6b9d11";
const other = "a3d1e7f0-2b6c-4e8a-b1d5-7c9e0f2a4b68";
const email = { table: "people", column: "email", rowId: id };

describe("ENC-2: AES-256-GCM envelope encryption", () => {
  test("ENC-2: a field round-trips with its owner's data key", () => {
    const key = newDataKey(id);
    const stored = encryptField(key, email, "amina@example.org");
    expect(stored).not.toContain("amina");
    expect(decryptField(key, email, stored)).toBe("amina@example.org");
  });

  test("ENC-2: every value gets a fresh 96-bit nonce", () => {
    const key = newDataKey(id);
    const a = encryptField(key, email, "same");
    const b = encryptField(key, email, "same");
    expect(a).not.toBe(b);
    expect(Buffer.from(a.split(".")[2]!, "base64url")).toHaveLength(12);
  });

  test("ENC-2: each person has their own data key", () => {
    const stored = encryptField(newDataKey(id), email, "amina@example.org");
    expect(() => decryptField(newDataKey(id), email, stored)).toThrow(DecryptionError);
  });

  test("ENC-2: a value moved to another row, column or table fails to decrypt", () => {
    const key = newDataKey(id);
    const stored = encryptField(key, email, "amina@example.org");
    expect(() => decryptField(key, { ...email, rowId: other }, stored)).toThrow(DecryptionError);
    expect(() => decryptField(key, { ...email, column: "full_name" }, stored)).toThrow(DecryptionError);
    expect(() => decryptField(key, { ...email, table: "guardians" }, stored)).toThrow(DecryptionError);
  });

  test("ENC-2: an altered value fails to decrypt", () => {
    const key = newDataKey(id);
    const [p, v, n, sealed] = encryptField(key, email, "amina@example.org").split(".");
    const bytes = Buffer.from(sealed!, "base64url");
    bytes[0] = bytes[0]! ^ 1;
    expect(() => decryptField(key, email, [p, v, n, bytes.toString("base64url")].join("."))).toThrow(DecryptionError);
  });

  test("ENC-2: data keys are wrapped by the key-encryption key, bound to their owner", () => {
    const keys = ring();
    const key = newDataKey(id);
    const wrapped = wrapDataKey(keys, key);
    expect(unwrapDataKey(keys, id, 1, wrapped).key.equals(key.key)).toBe(true);
    expect(() => unwrapDataKey(keys, other, 1, wrapped)).toThrow(DecryptionError);
    expect(() => unwrapDataKey(ring(), id, 1, wrapped)).toThrow(DecryptionError);
  });

  test("ENC-7: decryption errors never include the value", () => {
    expect.assertions(2);
    const key = newDataKey(id);
    const stored = encryptField(key, email, "amina@example.org");
    try {
      decryptField(newDataKey(id), email, stored);
    } catch (error) {
      expect(String(error)).not.toContain("amina");
      expect(String(error)).not.toContain(stored);
    }
  });
});

describe("ENC-4: key versions", () => {
  test("ENC-4: every value records its key version", () => {
    const keys = ring();
    const key = newDataKey(id, 3);
    expect(encryptField(key, email, "x").split(".").slice(0, 2)).toEqual(["f1", "3"]);
    expect(kekVersionOf(wrapDataKey(keys, key))).toBe(1);
  });

  test("ENC-4: the newest key-encryption key wraps, and older ones still unwrap", () => {
    const file = generateKeyFile();
    const oldRing = parseKeyFile(JSON.stringify(file));
    const key = newDataKey(id);
    const wrappedOld = wrapDataKey(oldRing, key);

    const rotated = parseKeyFile(
      JSON.stringify({ ...file, keyEncryptionKeys: [{ version: 2, key: generateKeyFile().blindIndexKey }, ...file.keyEncryptionKeys] }),
    );
    expect(kekVersionOf(wrapDataKey(rotated, key))).toBe(2);
    expect(unwrapDataKey(rotated, id, 1, wrappedOld).key.equals(key.key)).toBe(true);
  });

  test("ENC-4: a value needing a missing key version says which", () => {
    const key = newDataKey(id, 2);
    const stored = encryptField(key, email, "x");
    expect(() => decryptField(newDataKey(id, 1), email, stored)).toThrow(/version 2/);
  });
});

describe("ENC-3: the email blind index", () => {
  test("ENC-3: the same address, however typed, gives the same index", () => {
    const keys = ring();
    expect(emailIndex(keys, "  Amina@Example.ORG ")).toBe(emailIndex(keys, "amina@example.org"));
    expect(normaliseEmail(" A@B.org ")).toBe("a@b.org");
  });

  test("ENC-3: the index depends on its own key and reveals nothing", () => {
    const value = emailIndex(ring(), "amina@example.org");
    expect(value).not.toBe(emailIndex(ring(), "amina@example.org"));
    expect(value).not.toContain("amina");
    expect(Buffer.from(value, "base64url")).toHaveLength(32);
  });
});
