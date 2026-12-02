import { readFileSync } from "node:fs";
import { addBackupRecipient, generateBackupKey, generateKeyFile, getKeyRing, loadKeyRing, writeKeyFile } from "@/crypto/keys";
import { recordBackup } from "@/data/backups";
import { decryptBackup } from "@/ops/backup";
import { runBackup } from "@/worker/backup";
import { closeDb, connect, getDb } from "@/data/db";
import { seedDemo, wipeDemo } from "@/data/demo-seed";
import { isDemo } from "@/demo/mode";
import { migrateDatabase } from "@/data/migrate";
import { createFirstAdminLink } from "@/data/team";

// The app's own commands, run inside the container by deploy/vms.

const USAGE = `Usage:
  cli keys generate --out <file>   Create a key file (ENC-5); prints it once
  cli keys check [--file <file>]   Check a key file without showing its keys
  cli migrate                      Apply migrations as MIGRATION_DATABASE_URL
  cli setup-link                   A single-use link for creating the first admin
  cli keys add-backup-key [--file <file>]
                                   Add a backup key to an older key file; prints its private half once
  cli backup now                   Make an encrypted backup now (OPS-3)
  cli backup decrypt --identity <file> --in <file>
                                   Decrypt a backup to standard output, for pg_restore
  cli backup record-restore --file <name>
                                   Record a restore (OPS-4)
  cli demo seed                    Fill an empty demo with its made-up data (DEMO-2); demos only
  cli demo reset                   Empty a demo and fill it again (DEMO-6); demos only`;

const BACKUP_KEY_WARNING = [
  "",
  "This is the private half of the backup key, shown only once. Backups can",
  "only be restored with it, and it is not kept on this server, so a stolen",
  "server can't read its own backups. Save it now, somewhere safe and",
  "separate from both the server and the backups, such as a password",
  "manager:",
  "",
];

function option(args: string[], name: string) {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

async function main(args: string[]) {
  const [command, sub] = args;

  if (command === "keys" && sub === "generate") {
    const out = option(args, "--out");
    if (!out) throw new Error("Give the file to create with --out.");
    const backup = await generateBackupKey();
    const file = { ...generateKeyFile(), backupRecipient: backup.recipient };
    writeKeyFile(out, file);
    process.stdout.write(
      [
        `Created the key file ${out}, readable only by its owner.`,
        "",
        "Save a copy of it now, somewhere safe and separate from your backups,",
        "such as a password manager. Without these keys, the personal data in",
        "this installation and its backups can never be read again. They are",
        "shown only this once:",
        "",
        JSON.stringify(file, null, 2),
        ...BACKUP_KEY_WARNING,
        `  ${backup.identity}`,
        "",
      ].join("\n"),
    );
    return;
  }

  if (command === "keys" && sub === "add-backup-key") {
    const path = option(args, "--file") ?? process.env.VMS_KEY_FILE ?? "/etc/vms/keys.json";
    const backup = await generateBackupKey();
    addBackupRecipient(path, backup.recipient);
    process.stdout.write(["Added a backup key to " + path + ".", ...BACKUP_KEY_WARNING, `  ${backup.identity}`, ""].join("\n"));
    return;
  }

  if (command === "backup" && sub === "now") {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL isn't set.");
    try {
      const result = await runBackup(getDb(), getKeyRing(), url, process.env.VMS_BACKUP_DIR ?? "/backups");
      if (!result.ok) throw new Error("The backup failed. The worker's log has the details.");
      process.stdout.write(`${result.file}\n`);
    } finally {
      await closeDb();
    }
    return;
  }

  if (command === "backup" && sub === "decrypt") {
    const identityFile = option(args, "--identity");
    const input = option(args, "--in");
    if (!identityFile || !input) throw new Error("Give --identity <file> and --in <file>.");
    await decryptBackup(input, readFileSync(identityFile, "utf8"), process.stdout);
    return;
  }

  if (command === "backup" && sub === "record-restore") {
    const file = option(args, "--file");
    if (!file) throw new Error("Give the restored file's name with --file.");
    try {
      await recordBackup(getDb(), { kind: "restore", file, ok: true });
    } finally {
      await closeDb();
    }
    return;
  }

  if (command === "keys" && sub === "check") {
    const path = option(args, "--file") ?? process.env.VMS_KEY_FILE ?? "/etc/vms/keys.json";
    const ring = loadKeyRing(path);
    process.stdout.write(
      `The key file ${path} is valid: key-encryption key versions ${[...ring.keyEncryptionKeys.keys()].join(", ")}, newest ${ring.currentKekVersion}.\n`,
    );
    return;
  }

  if (command === "migrate") {
    const url = process.env.MIGRATION_DATABASE_URL;
    if (!url) throw new Error("MIGRATION_DATABASE_URL isn't set.");
    await migrateDatabase(url, option(args, "--folder"));
    process.stdout.write("The database is up to date.\n");
    return;
  }

  // DEMO-2, DEMO-6: as the database owner, since a reset empties the
  // append-only audit log too. Both refuse unless VMS_DEMO=1.
  if (command === "demo" && (sub === "seed" || sub === "reset")) {
    const url = process.env.MIGRATION_DATABASE_URL;
    const origin = process.env.APP_ORIGIN;
    if (!url || !origin) throw new Error("MIGRATION_DATABASE_URL and APP_ORIGIN must be set.");
    const { db, pool } = connect(url, 2);
    try {
      if (sub === "reset") await wipeDemo(db);
      const s = await seedDemo(db, getKeyRing(), origin.replace(/\/$/, ""));
      process.stdout.write(
        `The demo is ready: ${s.volunteers} volunteers, ${s.events} events, ${s.sessions} programme sessions, ${s.attendances} attendances, ${s.certificates} certificates, ${s.ratings} ratings, ${s.followUps} names to follow up.\n`,
      );
    } finally {
      await pool.end();
    }
    return;
  }

  if (command === "setup-link") {
    const origin = process.env.APP_ORIGIN;
    if (!origin) throw new Error("APP_ORIGIN isn't set.");
    try {
      const link = await createFirstAdminLink({ db: getDb() }, origin.replace(/\/$/, ""));
      process.stdout.write(
        link
          ? `Create the first admin account here, within 24 hours. The link works once:\n\n  ${link}\n\nRun ./vms ${isDemo() ? "demo " : ""}setup-link for a new one.\n`
          : "An admin already exists. Admins invite everyone else from the Team page.\n",
      );
    } finally {
      await closeDb();
    }
    return;
  }

  process.stdout.write(USAGE + "\n");
  if (command && command !== "help") process.exitCode = 2;
}

main(process.argv.slice(2)).catch((error: Error) => {
  process.stderr.write(`${error.name === "Error" ? "" : error.name + ": "}${error.message}\n`);
  process.exit(1);
});
