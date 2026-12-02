ALTER TABLE "settings" ALTER COLUMN "profile_fields" SET DEFAULT '{"preferredName":"optional","phone":"optional","address":"off","dateOfBirth":"off","emergencyContacts":"off","healthNotes":"off","languagesSpoken":"off","skills":"off","availability":"off"}'::jsonb;--> statement-breakpoint
ALTER TABLE "people" ADD COLUMN "availability" text;--> statement-breakpoint
-- VOL-13: the new field starts off, as every optional field does.
UPDATE "settings" SET "profile_fields" = "profile_fields" || '{"availability":"off"}'::jsonb WHERE NOT ("profile_fields" ? 'availability');
