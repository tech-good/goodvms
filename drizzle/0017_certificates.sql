CREATE TABLE "certificate_signature" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"data" "bytea" NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "certificate_signature_single_row" CHECK ("certificate_signature"."id" = 1),
	CONSTRAINT "certificate_signature_size" CHECK (octet_length("certificate_signature"."data") <= 1048576)
);
--> statement-breakpoint
CREATE TABLE "certificates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"number" text NOT NULL,
	"person_id" uuid NOT NULL,
	"full_name" text NOT NULL,
	"kind" text NOT NULL,
	"event_id" uuid,
	"programme_id" uuid,
	"activity" text NOT NULL,
	"from_date" text NOT NULL,
	"to_date" text NOT NULL,
	"minutes" integer NOT NULL,
	"sessions" integer,
	"issued_by" uuid,
	"issued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"revoked_by" uuid,
	CONSTRAINT "certificates_number_unique" UNIQUE("number"),
	CONSTRAINT "certificates_minutes" CHECK ("certificates"."minutes" >= 0)
);
--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "certificate_design" text DEFAULT 'classic' NOT NULL;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "signatory_name" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "signatory_title" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "certificate_verification" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "certificates" ADD CONSTRAINT "certificates_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "certificates" ADD CONSTRAINT "certificates_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "certificates" ADD CONSTRAINT "certificates_programme_id_programmes_id_fk" FOREIGN KEY ("programme_id") REFERENCES "public"."programmes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "certificates_one_per_event" ON "certificates" USING btree ("event_id","person_id") WHERE "certificates"."revoked_at" IS NULL AND "certificates"."kind" = 'event';--> statement-breakpoint
CREATE UNIQUE INDEX "certificates_one_per_programme_range" ON "certificates" USING btree ("programme_id","person_id","from_date","to_date") WHERE "certificates"."revoked_at" IS NULL AND "certificates"."kind" = 'programme';--> statement-breakpoint
CREATE INDEX "certificates_person" ON "certificates" USING btree ("person_id");