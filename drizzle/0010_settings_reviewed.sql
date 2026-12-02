ALTER TABLE "settings" ADD COLUMN "reviewed_at" timestamp with time zone;--> statement-breakpoint
-- Installations that have already saved their settings keep that step done.
UPDATE "settings" SET "reviewed_at" = (SELECT max("at") FROM "audit_log" WHERE "action" IN ('settings.update', 'settings.update.general'));
