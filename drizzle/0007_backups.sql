CREATE TABLE "backups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"file" text NOT NULL,
	"bytes" bigint,
	"ok" boolean NOT NULL,
	"problem" text,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "backups_kind_at" ON "backups" USING btree ("kind","at");--> statement-breakpoint
-- OPS-3: the worker backs up as the app's role, so it may read the
-- migrations journal too; restoring needs it.
GRANT USAGE ON SCHEMA drizzle TO vms_app;
--> statement-breakpoint
GRANT SELECT ON ALL TABLES IN SCHEMA drizzle TO vms_app;
--> statement-breakpoint
GRANT SELECT ON ALL SEQUENCES IN SCHEMA drizzle TO vms_app;
