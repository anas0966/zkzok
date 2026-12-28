CREATE TABLE "shipping_packages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"name" text NOT NULL,
	"length_cm" integer NOT NULL,
	"width_cm" integer NOT NULL,
	"height_cm" integer NOT NULL,
	"weight_grams" integer NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shipping_packages_size_check" CHECK ("shipping_packages"."length_cm" > 0 and "shipping_packages"."width_cm" > 0 and "shipping_packages"."height_cm" > 0 and "shipping_packages"."weight_grams" >= 0)
);
--> statement-breakpoint
ALTER TABLE "shipping_packages" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "shipping_rates" ADD COLUMN "carrier_app_id" text;--> statement-breakpoint
ALTER TABLE "shipping_rates" ADD COLUMN "carrier_service" text;--> statement-breakpoint
ALTER TABLE "shipping_rates" ADD COLUMN "carrier_fallback_price" bigint;--> statement-breakpoint
ALTER TABLE "shipping_packages" ADD CONSTRAINT "shipping_packages_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "shipping_packages_default_unique" ON "shipping_packages" USING btree ("store_id") WHERE "shipping_packages"."is_default";--> statement-breakpoint
ALTER TABLE "shipping_rates" ADD CONSTRAINT "shipping_rates_carrier_check" CHECK (("shipping_rates"."carrier_app_id" is null) = ("shipping_rates"."carrier_service" is null));--> statement-breakpoint
CREATE POLICY "tenant_store_isolation" ON "shipping_packages" AS PERMISSIVE FOR ALL TO public USING ("shipping_packages"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid) WITH CHECK ("shipping_packages"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid);--> statement-breakpoint
-- P5-08: the store's boxes under forced row-level security (the owner too).
ALTER TABLE "shipping_packages" FORCE ROW LEVEL SECURITY;
