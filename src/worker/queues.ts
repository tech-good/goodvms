// Every queue the worker serves. `vms migrate` creates them as the owner
// role, since creating a queue changes pg-boss's tables; the worker, as the
// app role, only uses them.

export const PGBOSS_SCHEMA = "pgboss";

export const QUEUES = {
  heartbeat: "heartbeat",
  cleanup: "cleanup",
  reminders: "reminders",
  emailHealth: "email-health",
  alerts: "alerts",
  retention: "retention",
  auditChain: "audit-chain",
  backup: "backup",
  sessions: "sessions",
  profiles: "profiles",
  thankYous: "thank-yous",
  followUps: "follow-ups",
  followUpDigest: "follow-up-digest",
} as const;
