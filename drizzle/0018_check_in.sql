CREATE TABLE "checkin_displays" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid,
	"session_id" uuid,
	"secret" text NOT NULL,
	"valid_from" timestamp with time zone NOT NULL,
	"valid_until" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "checkin_displays_one_target" CHECK (("checkin_displays"."event_id" IS NULL) <> ("checkin_displays"."session_id" IS NULL)),
	CONSTRAINT "checkin_displays_window" CHECK ("checkin_displays"."valid_until" > "checkin_displays"."valid_from")
);
--> statement-breakpoint
ALTER TABLE "auth_tokens" ADD COLUMN "intent_checkin_id" uuid;--> statement-breakpoint
ALTER TABLE "checkin_displays" ADD CONSTRAINT "checkin_displays_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checkin_displays" ADD CONSTRAINT "checkin_displays_session_id_programme_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."programme_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "checkin_displays_live" ON "checkin_displays" USING btree ("valid_until");