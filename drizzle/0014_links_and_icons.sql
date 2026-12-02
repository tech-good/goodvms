ALTER TABLE "brand_logo" ADD COLUMN "icon_32" "bytea";--> statement-breakpoint
ALTER TABLE "brand_logo" ADD COLUMN "icon_180" "bytea";--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "social_links" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "map_service" text DEFAULT 'openstreetmap' NOT NULL;