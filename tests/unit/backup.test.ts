import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable, Writable } from "node:stream";
import { describe, expect, test } from "vitest";
import { addBackupRecipient, generateBackupKey, generateKeyFile, loadKeyRing, writeKeyFile } from "@/crypto/keys";
import { backupName, decryptBackup, pgEnv, rotate, writeEncrypted } from "@/ops/backup";

const dir = () => mkdtempSync(path.join(tmpdir(), "goodvms-backup-"));
const collect = () => {
  const chunks: Buffer[] = [];
  const out = new Writable({ write: (c, _e, cb) => (chunks.push(Buffer.from(c)), cb()) });
  return { out, text: () => Buffer.concat(chunks).toString("utf8") };
};

describe("OPS-3: encrypted backups", () => {
  test("OPS-3: a backup is unreadable without the private key, and restores exactly with it", async () => {
    const { identity, recipient } = await generateBackupKey();
    expect(recipient).toMatch(/^age1[a-z0-9]{58}$/);
    expect(identity).toMatch(/^AGE-SECRET-KEY-1/);
    const d = dir();
    const dump = "PGDMP pretend dump: Amina Yusuf, amina@example.org\n".repeat(5000);
    const { file, bytes } = await writeEncrypted(Readable.from([Buffer.from(dump)]), recipient, d);
    expect(file).toMatch(/^goodvms-\d{8}-\d{6}\.dump\.age$/);
    expect(bytes).toBeGreaterThan(dump.length);
    const stored = readFileSync(path.join(d, file));
    expect(stored.toString("latin1")).not.toContain("Amina");
    expect(stored.subarray(0, 21).toString()).toBe("age-encryption.org/v1");

    const { out, text } = collect();
    await decryptBackup(path.join(d, file), identity, out);
    expect(text()).toBe(dump);

    const other = await generateBackupKey();
    await expect(decryptBackup(path.join(d, file), other.identity, collect().out)).rejects.toThrow();
  });

  test("OPS-3: the newest 14 backups are kept", async () => {
    const d = dir();
    for (let i = 0; i < 17; i++) writeFileSync(path.join(d, backupName(new Date(Date.UTC(2026, 9, 1 + i, 2, 17)))), "x");
    writeFileSync(path.join(d, "notes.txt"), "kept");
    const removed = await rotate(d);
    expect(removed).toHaveLength(3);
    expect(removed[0]).toBe("goodvms-20261001-021700.dump.age");
    expect(readdirSync(d)).toHaveLength(15);
  });

  test("OPS-3: pg_dump gets its password by environment, not on its command line", () => {
    expect(pgEnv("postgres://vms_app:s3cr%40t@db:5432/vms")).toEqual({ PGHOST: "db", PGPORT: "5432", PGUSER: "vms_app", PGPASSWORD: "s3cr@t", PGDATABASE: "vms" });
  });

  test("ENC-5, OPS-3: the key file holds only the backup key's public half; older key files can gain one", async () => {
    const d = dir();
    const file = path.join(d, "keys.json");
    writeKeyFile(file, generateKeyFile());
    expect(loadKeyRing(file).backupRecipient).toBeUndefined();
    const { identity, recipient } = await generateBackupKey();
    addBackupRecipient(file, recipient);
    expect(loadKeyRing(file).backupRecipient).toBe(recipient);
    expect(readFileSync(file, "utf8")).not.toContain(identity);
    expect(() => addBackupRecipient(file, recipient)).toThrow(/already/);
  });
});
