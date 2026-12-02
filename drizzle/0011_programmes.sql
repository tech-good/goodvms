CREATE TABLE "programme_members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"programme_id" uuid NOT NULL,
	"person_id" uuid,
	"status" text DEFAULT 'member' NOT NULL,
	"days" text[] DEFAULT '{}'::text[] NOT NULL,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	"left_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "programme_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"programme_id" uuid NOT NULL,
	"occurrence" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"location" text,
	"status" text DEFAULT 'scheduled' NOT NULL,
	"changed" boolean DEFAULT false NOT NULL,
	"reminded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "programme_sessions_ends_after_start" CHECK ("programme_sessions"."ends_at" > "programme_sessions"."starts_at")
);
--> statement-breakpoint
CREATE TABLE "programmes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"summary" text,
	"location" text NOT NULL,
	"tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"visibility" text DEFAULT 'public' NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"time_zone" text NOT NULL,
	"start_date" text NOT NULL,
	"start_time" text NOT NULL,
	"end_time" text NOT NULL,
	"rrule" text,
	"member_limit" integer,
	"created_by" uuid,
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "programmes_times" CHECK ("programmes"."end_time" > "programmes"."start_time"),
	CONSTRAINT "programmes_member_limit" CHECK ("programmes"."member_limit" IS NULL OR "programmes"."member_limit" BETWEEN 1 AND 10000)
);
--> statement-breakpoint
CREATE TABLE "session_attendance" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"person_id" uuid,
	"status" text NOT NULL,
	"minutes" integer,
	"adjustment_reason" text,
	"marked_by" uuid,
	"marked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "session_attendance_minutes" CHECK ("session_attendance"."minutes" IS NULL OR "session_attendance"."minutes" BETWEEN 0 AND 1440)
);
--> statement-breakpoint
ALTER TABLE "programme_members" ADD CONSTRAINT "programme_members_programme_id_programmes_id_fk" FOREIGN KEY ("programme_id") REFERENCES "public"."programmes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "programme_members" ADD CONSTRAINT "programme_members_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "programme_sessions" ADD CONSTRAINT "programme_sessions_programme_id_programmes_id_fk" FOREIGN KEY ("programme_id") REFERENCES "public"."programmes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_attendance" ADD CONSTRAINT "session_attendance_session_id_programme_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."programme_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_attendance" ADD CONSTRAINT "session_attendance_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "programme_members_once" ON "programme_members" USING btree ("programme_id","person_id") WHERE "programme_members"."status" = 'member';--> statement-breakpoint
CREATE INDEX "programme_members_person" ON "programme_members" USING btree ("person_id");--> statement-breakpoint
CREATE UNIQUE INDEX "programme_sessions_occurrence" ON "programme_sessions" USING btree ("programme_id","occurrence");--> statement-breakpoint
CREATE INDEX "programme_sessions_upcoming" ON "programme_sessions" USING btree ("status","starts_at");--> statement-breakpoint
CREATE INDEX "programmes_status" ON "programmes" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "session_attendance_once" ON "session_attendance" USING btree ("session_id","person_id");--> statement-breakpoint
CREATE INDEX "session_attendance_person" ON "session_attendance" USING btree ("person_id");