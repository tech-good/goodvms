CREATE TABLE "brand_photos" (
	"slot" smallint PRIMARY KEY NOT NULL,
	"alt" text NOT NULL,
	"large" "bytea" NOT NULL,
	"small" "bytea" NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "brand_photos_slot" CHECK ("brand_photos"."slot" BETWEEN 1 AND 3),
	CONSTRAINT "brand_photos_alt" CHECK (char_length("brand_photos"."alt") BETWEEN 1 AND 200),
	CONSTRAINT "brand_photos_size" CHECK (octet_length("brand_photos"."large") + octet_length("brand_photos"."small") <= 8388608)
);
