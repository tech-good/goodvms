CREATE TABLE "email_health" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"ok" boolean DEFAULT true NOT NULL,
	"problem" text,
	"checked_at" timestamp with time zone,
	"last_ok_at" timestamp with time zone,
	CONSTRAINT "email_health_single_row" CHECK ("email_health"."id" = 1)
);
--> statement-breakpoint
ALTER TABLE "event_signups" ADD COLUMN "reminded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "people" ADD COLUMN "announcements_opt_out" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "reminder_hours" smallint DEFAULT 24 NOT NULL;--> statement-breakpoint
ALTER TABLE "settings" ADD CONSTRAINT "settings_reminder_hours" CHECK ("settings"."reminder_hours" BETWEEN 0 AND 168);--> statement-breakpoint
INSERT INTO "email_health" ("id") VALUES (1) ON CONFLICT DO NOTHING;
