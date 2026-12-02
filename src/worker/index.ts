import { PgBoss } from "pg-boss";
import { getKeyRing } from "@/crypto/keys";
import { connect } from "@/data/db";
import { purgeExpired } from "@/data/maintenance";
import { createTransport, mailConfigFromEnv } from "@/email/transport";
import { log } from "@/log";
import { eq } from "drizzle-orm";
import { processAlerts } from "@/data/alerts";
import { appendAudit, pruneAuditLog, verifyAuditChain } from "@/data/audit";
import { queueReminders, queueThankYous } from "@/data/messaging";
import { sendFollowUpDigest, updateFollowUps } from "@/data/followup";
import { remindIncompleteProfiles } from "@/data/profile-reminders";
import { extendAllSessions } from "@/data/programmes";
import { applyRetention } from "@/data/privacy";
import { settings } from "@/data/schema";
import { runBackup } from "./backup";
import { checkEmailHealth, sendDueEmails } from "./email";
import { PGBOSS_SCHEMA, QUEUES } from "./queues";
import { checkDemoMarkerAt } from "@/data/demo";

// The worker runs every scheduled and slow job (plan section 2): it sends
// the email outbox, and cleans up expired sign-ups, links and sessions.

const EMAIL_POLL_MS = 5_000;

export function createBoss(connectionString: string) {
  // As the app role: no schema changes (HRD-2). `vms migrate` installs
  // pg-boss's tables and queues as the owner.
  return new PgBoss({ connectionString, schema: PGBOSS_SCHEMA, migrate: false, createSchema: false });
}

export async function startWorker(connectionString: string) {
  const { db, pool } = connect(connectionString, 4);
  const keys = getKeyRing();
  const boss = createBoss(connectionString);
  boss.on("error", (error) => log.error("Worker error", { error }));
  await boss.start();

  await boss.work(QUEUES.heartbeat, async () => {
    log.info("Heartbeat", { queue: QUEUES.heartbeat });
  });
  await boss.schedule(QUEUES.heartbeat, "*/5 * * * *");

  await boss.work(QUEUES.cleanup, async () => {
    const result = await purgeExpired(db);
    log.info("Clean-up done", result);
  });
  await boss.schedule(QUEUES.cleanup, "7 * * * *");

  const mail = mailConfigFromEnv(process.env);
  const transport = mail ? createTransport(mail) : null;
  const origin = (process.env.APP_ORIGIN ?? "").replace(/\/$/, "");

  await boss.work(QUEUES.reminders, async () => {
    if (!origin) return log.warn("APP_ORIGIN isn't set: reminders wait until it is.");
    const queued = await queueReminders(db, keys, origin);
    if (queued) log.info("Reminders queued", { count: queued });
  });
  await boss.schedule(QUEUES.reminders, "*/5 * * * *");

  // ENG-1: a thank-you to each volunteer marked attended, once.
  await boss.work(QUEUES.thankYous, async () => {
    if (!origin) return;
    const queued = await queueThankYous(db, keys, origin);
    if (queued) log.info("Thank-yous queued", { count: queued });
  });
  await boss.schedule(QUEUES.thankYous, "*/15 * * * *");

  // ENG-4: nightly, the "to follow up" list.
  await boss.work(QUEUES.followUps, async () => {
    const result = await updateFollowUps(db);
    log.info("Follow-up list updated", result);
  });
  await boss.schedule(QUEUES.followUps, "11 2 * * *");

  // ENG-5: weekly, on Monday mornings, how many names are new.
  await boss.work(QUEUES.followUpDigest, async () => {
    if (!origin) return;
    const count = await sendFollowUpDigest(db, keys, origin);
    if (count) log.info("Follow-up digest sent", { count });
  });
  await boss.schedule(QUEUES.followUpDigest, process.env.VMS_FOLLOW_UP_DIGEST_CRON ?? "37 0 * * 1");

  await boss.work(QUEUES.emailHealth, async () => checkEmailHealth(db, transport));
  await boss.schedule(QUEUES.emailHealth, "23 * * * *");
  void checkEmailHealth(db, transport);

  // AUD-2: alert rules over new audit entries.
  await boss.work(QUEUES.alerts, async () => {
    if (origin) await processAlerts(db, keys, origin);
  });
  await boss.schedule(QUEUES.alerts, "* * * * *");

  // PRG-2: every programme's sessions stay generated a year ahead.
  await boss.work(QUEUES.sessions, async () => {
    const programmes = await extendAllSessions({ db });
    log.info("Programme sessions extended", { programmes });
  });
  await boss.schedule(QUEUES.sessions, "31 1 * * *");

  // VOL-14: volunteers missing a newly required field are asked once.
  await boss.work(QUEUES.profiles, async () => {
    if (!origin) return;
    const result = await remindIncompleteProfiles(db, keys, origin);
    if (result.checked) log.info("Profiles checked for required fields", result);
  });
  await boss.schedule(QUEUES.profiles, "*/10 * * * *");

  // PRV-7: warnings, then erasure, for long-inactive volunteers.
  await boss.work(QUEUES.retention, async () => {
    if (!origin) return;
    const result = await applyRetention(db, keys, origin);
    log.info("Retention applied", result);
  });
  await boss.schedule(QUEUES.retention, "41 3 * * *");

  // AUD-4 and the audit chain: prune old entries, then check what's left.
  await boss.work(QUEUES.auditChain, async () => {
    const [config] = await db.select({ months: settings.auditRetentionMonths }).from(settings).where(eq(settings.id, 1));
    const pruned = await pruneAuditLog(db, config?.months ?? 12);
    const result = await verifyAuditChain(db);
    if (!result.ok) {
      log.error("The audit log's chain is broken", { entryId: result.brokenAt });
      await appendAudit(db, null, "audit.chain-broken", "audit-entry", String(result.brokenAt));
    }
    log.info("Audit log checked", { pruned, ...result });
  });
  await boss.schedule(QUEUES.auditChain, "53 2 * * *");

  // OPS-3: a daily encrypted backup.
  await boss.work(QUEUES.backup, async () => {
    await runBackup(db, keys, connectionString, process.env.VMS_BACKUP_DIR ?? "/backups");
  });
  await boss.schedule(QUEUES.backup, process.env.VMS_BACKUP_CRON ?? "17 2 * * *");

  let timer: NodeJS.Timeout | undefined;
  if (mail && transport) {
    const tick = async () => {
      try {
        while ((await sendDueEmails(db, keys, transport, mail.from, origin)) > 0);
      } catch (error) {
        log.error("Email loop failed", { error });
      }
      timer = setTimeout(tick, EMAIL_POLL_MS);
    };
    void tick();
  } else {
    log.warn("SMTP_HOST isn't set: email waits in the outbox until it is.");
  }

  log.info("Worker started", { queues: Object.values(QUEUES), smtpConfigured: Boolean(mail) });
  return {
    boss,
    async stop() {
      clearTimeout(timer);
      await boss.stop({ graceful: true, timeout: 20_000 });
      await pool.end();
    },
  };
}

export async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    log.error("DATABASE_URL isn't set.");
    process.exit(1);
  }
  // DEMO-5: never run a demo's database as a real installation.
  try {
    await checkDemoMarkerAt(url);
  } catch (error) {
    log.error("Not starting", { error });
    process.exit(1);
  }
  const worker = await startWorker(url);
  const stop = async (signal: string) => {
    log.info("Worker stopping", { signal });
    await worker.stop();
    process.exit(0);
  };
  process.once("SIGTERM", () => void stop("SIGTERM"));
  process.once("SIGINT", () => void stop("SIGINT"));
}
