import { chmodSync, mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { KeyFileError, generateKeyFile, loadKeyRing, parseKeyFile, writeKeyFile } from "@/crypto/keys";

const dir = () => mkdtempSync(path.join(tmpdir(), "goodvms-keys-"));

describe("ENC-5: the key file", () => {
  test("ENC-5: install generates fresh 256-bit keys", () => {
    const a = generateKeyFile();
    const b = generateKeyFile();
    expect(a.blindIndexKey).not.toBe(b.blindIndexKey);
    expect(a.keyEncryptionKeys[0]!.key).not.toBe(a.blindIndexKey);
    const ring = parseKeyFile(JSON.stringify(a));
    expect(ring.keyEncryptionKeys.get(1)).toHaveLength(32);
    expect(ring.blindIndexKey).toHaveLength(32);
  });

  test.skipIf(process.platform === "win32")("ENC-5: the key file is written readable only by its owner", () => {
    const file = path.join(dir(), "keys.json");
    writeKeyFile(file, generateKeyFile());
    expect(statSync(file).mode & 0o777).toBe(0o400);
    expect(() => loadKeyRing(file)).not.toThrow();
  });

  test("ENC-5: an existing key file is never overwritten", () => {
    const file = path.join(dir(), "keys.json");
    writeKeyFile(file, generateKeyFile());
    const before = readFileSync(file, "utf8");
    expect(() => writeKeyFile(file, generateKeyFile())).toThrow();
    expect(readFileSync(file, "utf8")).toBe(before);
  });

  test.skipIf(process.platform === "win32")("ENC-5: a key file others can read is refused", () => {
    const file = path.join(dir(), "keys.json");
    writeKeyFile(file, generateKeyFile());
    chmodSync(file, 0o644);
    expect(() => loadKeyRing(file)).toThrow(/chmod 400/);
  });

  test("ENC-5: a malformed key file names the fields at fault, never the keys", () => {
    const file = generateKeyFile();
    const bad = JSON.stringify({ ...file, blindIndexKey: "c2hvcnQ" });
    expect.assertions(3);
    expect(() => parseKeyFile(bad)).toThrow(KeyFileError);
    try {
      parseKeyFile(bad);
    } catch (error) {
      expect(String(error)).toContain("blindIndexKey");
      expect(String(error)).not.toContain(file.keyEncryptionKeys[0]!.key);
    }
  });

  test("ENC-4: the newest key-encryption key version is current", () => {
    const file = generateKeyFile();
    const extra = { version: 7, key: generateKeyFile().blindIndexKey };
    expect(parseKeyFile(JSON.stringify({ ...file, keyEncryptionKeys: [extra, ...file.keyEncryptionKeys] })).currentKekVersion).toBe(7);
    expect(() =>
      parseKeyFile(JSON.stringify({ ...file, keyEncryptionKeys: [file.keyEncryptionKeys[0], file.keyEncryptionKeys[0]] })),
    ).toThrow(KeyFileError);
  });
});
