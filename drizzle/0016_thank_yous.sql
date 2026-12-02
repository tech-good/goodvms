ALTER TABLE "event_signups" ADD COLUMN "thanked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "thank_yous" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "people" ADD COLUMN "thank_yous_opt_out" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "programmes" ADD COLUMN "thank_yous" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "session_attendance" ADD COLUMN "thanked_at" timestamp with time zone;