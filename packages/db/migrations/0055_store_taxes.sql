CREATE TABLE "store_tax_regions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"country" text NOT NULL,
	"tax_name" text NOT NULL,
	"rate_basis_points" integer NOT NULL,
	"registration_number" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "store_tax_regions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "store_tax_settings" (
	"store_id" uuid PRIMARY KEY NOT NULL,
	"prices_include_tax" boolean DEFAULT true NOT NULL,
	"charge_tax_on_shipping" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid
);
--> statement-breakpoint
ALTER TABLE "store_tax_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "store_tax_regions" ADD CONSTRAINT "store_tax_regions_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_tax_settings" ADD CONSTRAINT "store_tax_settings_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "store_tax_regions_country_unique" ON "store_tax_regions" USING btree ("store_id","country");--> statement-breakpoint
CREATE POLICY "tenant_store_isolation" ON "store_tax_regions" AS PERMISSIVE FOR ALL TO public USING ("store_tax_regions"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid) WITH CHECK ("store_tax_regions"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_store_isolation" ON "store_tax_settings" AS PERMISSIVE FOR ALL TO public USING ("store_tax_settings"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid) WITH CHECK ("store_tax_settings"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid);