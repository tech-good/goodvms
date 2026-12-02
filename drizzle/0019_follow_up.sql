CREATE TABLE "feedback" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"signup_id" uuid,
	"attendance_id" uuid,
	"event_id" uuid,
	"programme_id" uuid,
	"person_id" uuid,
	"rating" smallint NOT NULL,
	"comment" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "feedback_rating" CHECK ("feedback"."rating" BETWEEN 1 AND 3),
	CONSTRAINT "feedback_one_target" CHECK (("feedback"."signup_id" IS NULL) <> ("feedback"."attendance_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "follow_ups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"person_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"programme_id" uuid,
	"last_attended_at" timestamp with time zone NOT NULL,
	"detected_at" timestamp with time zone DEFAULT now() NOT NULL,
	"notified_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"closed_reason" text,
	"closed_by" uuid,
	"note" text,
	CONSTRAINT "follow_ups_programme" CHECK (("follow_ups"."kind" = 'programme') = ("follow_ups"."programme_id" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "feedback" ADD CONSTRAINT "feedback_signup_id_event_signups_id_fk" FOREIGN KEY ("signup_id") REFERENCES "public"."event_signups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feedback" ADD CONSTRAINT "feedback_attendance_id_session_attendance_id_fk" FOREIGN KEY ("attendance_id") REFERENCES "public"."session_attendance"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feedback" ADD CONSTRAINT "feedback_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feedback" ADD CONSTRAINT "feedback_programme_id_programmes_id_fk" FOREIGN KEY ("programme_id") REFERENCES "public"."programmes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feedback" ADD CONSTRAINT "feedback_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "follow_ups" ADD CONSTRAINT "follow_ups_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "follow_ups" ADD CONSTRAINT "follow_ups_programme_id_programmes_id_fk" FOREIGN KEY ("programme_id") REFERENCES "public"."programmes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "feedback_signup" ON "feedback" USING btree ("signup_id");--> statement-breakpoint
CREATE UNIQUE INDEX "feedback_attendance" ON "feedback" USING btree ("attendance_id");--> statement-breakpoint
CREATE INDEX "feedback_event" ON "feedback" USING btree ("event_id");--> statement-breakpoint
CREATE INDEX "feedback_programme" ON "feedback" USING btree ("programme_id");--> statement-breakpoint
CREATE UNIQUE INDEX "follow_ups_open_events" ON "follow_ups" USING btree ("person_id") WHERE "follow_ups"."closed_at" IS NULL AND "follow_ups"."kind" = 'events';--> statement-breakpoint
CREATE UNIQUE INDEX "follow_ups_open_programme" ON "follow_ups" USING btree ("person_id","programme_id") WHERE "follow_ups"."closed_at" IS NULL AND "follow_ups"."kind" = 'programme';--> statement-breakpoint
CREATE INDEX "follow_ups_person" ON "follow_ups" USING btree ("person_id");