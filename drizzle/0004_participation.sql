ALTER TABLE "event_signups" DROP CONSTRAINT "event_signups_person_id_people_id_fk";
--> statement-breakpoint
DROP INDEX "event_signups_one_per_event";--> statement-breakpoint
ALTER TABLE "event_signups" ALTER COLUMN "person_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "event_signups" ADD COLUMN "minutes" integer;--> statement-breakpoint
ALTER TABLE "event_signups" ADD COLUMN "adjustment_reason" text;--> statement-breakpoint
ALTER TABLE "event_signups" ADD COLUMN "marked_by" uuid;--> statement-breakpoint
ALTER TABLE "event_signups" ADD COLUMN "marked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "cancellation_cutoff_hours" smallint DEFAULT 24 NOT NULL;--> statement-breakpoint
ALTER TABLE "event_signups" ADD CONSTRAINT "event_signups_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "event_signups_one_place_per_event" ON "event_signups" USING btree ("event_id","person_id") WHERE "event_signups"."status" <> 'cancelled';--> statement-breakpoint
CREATE INDEX "event_signups_person" ON "event_signups" USING btree ("person_id");--> statement-breakpoint
ALTER TABLE "event_signups" ADD CONSTRAINT "event_signups_minutes" CHECK ("event_signups"."minutes" IS NULL OR "event_signups"."minutes" BETWEEN 0 AND 1440);--> statement-breakpoint
ALTER TABLE "settings" ADD CONSTRAINT "settings_cancellation_cutoff" CHECK ("settings"."cancellation_cutoff_hours" BETWEEN 0 AND 168);