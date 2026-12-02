CREATE TABLE "brand_logo" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"content_type" text NOT NULL,
	"data" "bytea" NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "brand_logo_single_row" CHECK ("brand_logo"."id" = 1),
	CONSTRAINT "brand_logo_size" CHECK (octet_length("brand_logo"."data") <= 1048576)
);
--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "welcome_text" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "footer_contact" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "accent_colour" text DEFAULT '' NOT NULL;