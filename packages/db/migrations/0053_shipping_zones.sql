CREATE TABLE "shipping_profiles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"is_default" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "shipping_profiles" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "shipping_rates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"zone_id" uuid NOT NULL,
	"name" text NOT NULL,
	"min_days" integer,
	"max_days" integer,
	"price" bigint NOT NULL,
	"min_subtotal" bigint,
	"max_subtotal" bigint,
	"regions" text[] DEFAULT '{}' NOT NULL,
	"cutoff" text,
	"cod_allowed" boolean DEFAULT true NOT NULL,
	"position" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "shipping_rates" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "shipping_zones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"profile_id" uuid NOT NULL,
	"name" text NOT NULL,
	"countries" text[] DEFAULT '{}' NOT NULL,
	"regions" text[] DEFAULT '{}' NOT NULL,
	"rest_of_world" boolean DEFAULT false NOT NULL,
	"cod_enabled" boolean DEFAULT false NOT NULL,
	"cod_fee" bigint DEFAULT 0 NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "shipping_zones" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "shipping_profiles" ADD CONSTRAINT "shipping_profiles_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shipping_rates" ADD CONSTRAINT "shipping_rates_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shipping_rates" ADD CONSTRAINT "shipping_rates_zone_id_shipping_zones_id_fk" FOREIGN KEY ("zone_id") REFERENCES "public"."shipping_zones"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shipping_zones" ADD CONSTRAINT "shipping_zones_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shipping_zones" ADD CONSTRAINT "shipping_zones_profile_id_shipping_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."shipping_profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "shipping_profiles_default_unique" ON "shipping_profiles" USING btree ("store_id") WHERE "shipping_profiles"."is_default";--> statement-breakpoint
CREATE INDEX "shipping_rates_zone_idx" ON "shipping_rates" USING btree ("zone_id","position");--> statement-breakpoint
CREATE INDEX "shipping_zones_profile_idx" ON "shipping_zones" USING btree ("profile_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "shipping_zones_rest_unique" ON "shipping_zones" USING btree ("profile_id") WHERE "shipping_zones"."rest_of_world";--> statement-breakpoint
CREATE POLICY "tenant_store_isolation" ON "shipping_profiles" AS PERMISSIVE FOR ALL TO public USING ("shipping_profiles"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid) WITH CHECK ("shipping_profiles"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_store_isolation" ON "shipping_rates" AS PERMISSIVE FOR ALL TO public USING ("shipping_rates"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid) WITH CHECK ("shipping_rates"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_store_isolation" ON "shipping_zones" AS PERMISSIVE FOR ALL TO public USING ("shipping_zones"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid) WITH CHECK ("shipping_zones"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid);