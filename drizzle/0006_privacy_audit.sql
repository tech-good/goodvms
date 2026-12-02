CREATE TABLE "alert_state" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"last_audit_id" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "alert_state_single_row" CHECK ("alert_state"."id" = 1)
);
--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "records" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "prev_hash" text;--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "hash" text;--> statement-breakpoint
ALTER TABLE "people" ADD COLUMN "retention_warned_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "retention_months" smallint DEFAULT 24 NOT NULL;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "audit_retention_months" smallint DEFAULT 12 NOT NULL;--> statement-breakpoint
CREATE INDEX "audit_log_actor_at" ON "audit_log" USING btree ("actor_id","at");--> statement-breakpoint
CREATE INDEX "audit_log_subject" ON "audit_log" USING btree ("subject_id","at");--> statement-breakpoint
CREATE INDEX "audit_log_at" ON "audit_log" USING btree ("at");--> statement-breakpoint
ALTER TABLE "settings" ADD CONSTRAINT "settings_retention" CHECK ("settings"."retention_months" BETWEEN 6 AND 120);--> statement-breakpoint
ALTER TABLE "settings" ADD CONSTRAINT "settings_audit_retention" CHECK ("settings"."audit_retention_months" BETWEEN 3 AND 120);--> statement-breakpoint
INSERT INTO "alert_state" ("id") VALUES (1) ON CONFLICT DO NOTHING;
--> statement-breakpoint
-- AUD-4: the app's role can't delete audit entries, so retention pruning
-- goes through this function, which runs as its owner. It only removes
-- entries older than the cut-off, and never anything from the last 90 days.
CREATE FUNCTION prune_audit_log(cutoff timestamptz) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE removed bigint;
BEGIN
  IF cutoff > now() - interval '90 days' THEN
    RAISE EXCEPTION 'audit entries from the last 90 days are always kept';
  END IF;
  DELETE FROM audit_log WHERE at < cutoff;
  GET DIAGNOSTICS removed = ROW_COUNT;
  RETURN removed;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION prune_audit_log(timestamptz) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION prune_audit_log(timestamptz) TO vms_app;
