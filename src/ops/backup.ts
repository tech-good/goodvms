import { spawn } from "node:child_process";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { Readable, Writable } from "node:stream";
import { pipeline } from "node:stream/promises";

// OPS-3: backups are a pg_dump of the whole database, streamed through age
// encryption to a file in the backups directory. Only the backup key's
// public half is on the server, so the server can make backups but not
// read them. The newest 14 are kept; copying them elsewhere is the
// organisation's job (docs/install.md).

export const KEEP = 14;
const NAME = /^goodvms-\d{8}-\d{6}\.dump\.age$/;

/** Connection settings for pg_dump, from a URL, passed by environment so no password shows in the process list. */
export function pgEnv(url: string): Record<string, string> {
  const u = new URL(url);
  return {
    PGHOST: u.hostname,
    PGPORT: u.port || "5432",
    PGUSER: decodeURIComponent(u.username),
    PGPASSWORD: decodeURIComponent(u.password),
    PGDATABASE: u.pathname.replace(/^\//, ""),
  };
}

export function backupName(now = new Date()): string {
  const s = now.toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
  return `goodvms-${s}.dump.age`;
}

/** Runs pg_dump in PostgreSQL's custom format, as a stream. */
export function pgDump(url: string): { stream: Readable; done: Promise<void> } {
  const child = spawn("pg_dump", ["--format=custom", "--no-password"], { env: { ...process.env, ...pgEnv(url) }, stdio: ["ignore", "pipe", "pipe"] });
  let stderr = "";
  child.stderr.on("data", (d: Buffer) => (stderr += d.toString()));
  const done = new Promise<void>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve() : reject(Object.assign(new Error(`pg_dump exited with ${code}`), { code: "PG_DUMP", detail: stderr.slice(0, 500) }))));
  });
  return { stream: child.stdout, done };
}

/** Encrypts a stream for the backup recipient and writes it, atomically, into `dir`. Returns the file's name and size. */
export async function writeEncrypted(source: Readable, recipient: string, dir: string, name = backupName()): Promise<{ file: string; bytes: number }> {
  const { Encrypter } = await import("age-encryption");
  await mkdir(dir, { recursive: true });
  const encrypter = new Encrypter();
  encrypter.addRecipient(recipient);
  const encrypted = await encrypter.encrypt(Readable.toWeb(source) as ReadableStream<Uint8Array>);
  const partial = path.join(dir, `.${name}.partial`);
  try {
    await pipeline(Readable.fromWeb(encrypted as unknown as import("node:stream/web").ReadableStream<Uint8Array>), createWriteStream(partial, { mode: 0o600 }));
    await rename(partial, path.join(dir, name));
  } catch (error) {
    await rm(partial, { force: true });
    throw error;
  }
  return { file: name, bytes: (await stat(path.join(dir, name))).size };
}

/** Decrypts a backup file with the backup key's private half, into a writable stream. */
export async function decryptBackup(file: string, identity: string, out: Writable): Promise<void> {
  const { Decrypter } = await import("age-encryption");
  const decrypter = new Decrypter();
  decrypter.addIdentity(identity.trim());
  const plain = await decrypter.decrypt(Readable.toWeb(createReadStream(file)) as ReadableStream<Uint8Array>);
  await pipeline(Readable.fromWeb(plain as unknown as import("node:stream/web").ReadableStream<Uint8Array>), out);
}

/** Keeps the newest KEEP backups in `dir`; removes older ones. */
export async function rotate(dir: string, keep = KEEP): Promise<string[]> {
  const files = (await readdir(dir)).filter((f) => NAME.test(f)).sort();
  const old = files.slice(0, Math.max(0, files.length - keep));
  for (const f of old) await rm(path.join(dir, f), { force: true });
  return old;
}
