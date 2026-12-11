-- (id, account_id) on stores first: the inventory tables reference it (P2-07).
ALTER TABLE "stores" ADD CONSTRAINT "stores_id_account_unique" UNIQUE("id","account_id");--> statement-breakpoint
CREATE TABLE "inventory_levels" (
	"account_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"store_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"on_hand" integer DEFAULT 0 NOT NULL,
	"reserved" integer DEFAULT 0 NOT NULL,
	"incoming" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inventory_levels_location_id_store_id_variant_id_pk" PRIMARY KEY("location_id","store_id","variant_id"),
	CONSTRAINT "inventory_levels_quantities_check" CHECK ("inventory_levels"."on_hand" >= 0 and "inventory_levels"."reserved" >= 0 and "inventory_levels"."incoming" >= 0)
);
--> statement-breakpoint
ALTER TABLE "inventory_levels" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "inventory_movements" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"account_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"store_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"delta" integer NOT NULL,
	"on_hand_after" integer NOT NULL,
	"reason" text NOT NULL,
	"note" text,
	"transfer_id" uuid,
	"actor_user_id" uuid,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "inventory_movements" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "inventory_transfer_lines" (
	"account_id" uuid NOT NULL,
	"transfer_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"from_variant_id" uuid NOT NULL,
	"to_variant_id" uuid NOT NULL,
	"quantity" integer NOT NULL,
	CONSTRAINT "inventory_transfer_lines_transfer_id_position_pk" PRIMARY KEY("transfer_id","position"),
	CONSTRAINT "inventory_transfer_lines_quantity_check" CHECK ("inventory_transfer_lines"."quantity" > 0)
);
--> statement-breakpoint
ALTER TABLE "inventory_transfer_lines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "inventory_transfers" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"account_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"from_location_id" uuid NOT NULL,
	"to_location_id" uuid NOT NULL,
	"from_store_id" uuid NOT NULL,
	"to_store_id" uuid NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"reason" text NOT NULL,
	"note" text,
	"carrier" text,
	"tracking_number" text,
	"expected_on" date,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone,
	"received_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inventory_transfers_id_account_unique" UNIQUE("id","account_id"),
	CONSTRAINT "inventory_transfers_account_number_unique" UNIQUE("account_id","number"),
	CONSTRAINT "inventory_transfers_route_check" CHECK ("inventory_transfers"."from_location_id" <> "inventory_transfers"."to_location_id" or "inventory_transfers"."from_store_id" <> "inventory_transfers"."to_store_id")
);
--> statement-breakpoint
ALTER TABLE "inventory_transfers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "location_stores" (
	"account_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"store_id" uuid NOT NULL,
	"priority" integer NOT NULL,
	"fulfils_online" boolean DEFAULT true NOT NULL,
	"pickup" boolean DEFAULT false NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "location_stores_location_id_store_id_pk" PRIMARY KEY("location_id","store_id"),
	CONSTRAINT "location_stores_priority_check" CHECK ("location_stores"."priority" > 0)
);
--> statement-breakpoint
ALTER TABLE "location_stores" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "locations" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"account_id" uuid NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"shared" boolean DEFAULT true NOT NULL,
	"operator_name" text,
	"address_line" text,
	"city" text,
	"country" text NOT NULL,
	"phone" text,
	"capacity_units" integer,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "locations_id_account_unique" UNIQUE("id","account_id"),
	CONSTRAINT "locations_kind_check" CHECK ("locations"."kind" in ('warehouse', 'retail', 'third_party')),
	CONSTRAINT "locations_capacity_check" CHECK (coalesce("locations"."capacity_units", 1) > 0)
);
--> statement-breakpoint
ALTER TABLE "locations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "store_inventory_settings" (
	"store_id" uuid PRIMARY KEY NOT NULL,
	"fulfilment_rule" text DEFAULT 'priority' NOT NULL,
	"protect_other_stores" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "store_inventory_settings_rule_check" CHECK ("store_inventory_settings"."fulfilment_rule" in ('priority', 'closest'))
);
--> statement-breakpoint
ALTER TABLE "store_inventory_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "inventory_levels" ADD CONSTRAINT "inventory_levels_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_levels" ADD CONSTRAINT "inventory_levels_location_fk" FOREIGN KEY ("location_id","account_id") REFERENCES "public"."locations"("id","account_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_levels" ADD CONSTRAINT "inventory_levels_store_fk" FOREIGN KEY ("store_id","account_id") REFERENCES "public"."stores"("id","account_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_levels" ADD CONSTRAINT "inventory_levels_variant_fk" FOREIGN KEY ("variant_id","store_id") REFERENCES "public"."product_variants"("id","store_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_transfer_lines" ADD CONSTRAINT "inventory_transfer_lines_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_transfer_lines" ADD CONSTRAINT "inventory_transfer_lines_transfer_fk" FOREIGN KEY ("transfer_id","account_id") REFERENCES "public"."inventory_transfers"("id","account_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_transfers" ADD CONSTRAINT "inventory_transfers_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_transfers" ADD CONSTRAINT "inventory_transfers_from_location_fk" FOREIGN KEY ("from_location_id","account_id") REFERENCES "public"."locations"("id","account_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_transfers" ADD CONSTRAINT "inventory_transfers_to_location_fk" FOREIGN KEY ("to_location_id","account_id") REFERENCES "public"."locations"("id","account_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_transfers" ADD CONSTRAINT "inventory_transfers_from_store_fk" FOREIGN KEY ("from_store_id","account_id") REFERENCES "public"."stores"("id","account_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_transfers" ADD CONSTRAINT "inventory_transfers_to_store_fk" FOREIGN KEY ("to_store_id","account_id") REFERENCES "public"."stores"("id","account_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "location_stores" ADD CONSTRAINT "location_stores_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "location_stores" ADD CONSTRAINT "location_stores_location_fk" FOREIGN KEY ("location_id","account_id") REFERENCES "public"."locations"("id","account_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "location_stores" ADD CONSTRAINT "location_stores_store_fk" FOREIGN KEY ("store_id","account_id") REFERENCES "public"."stores"("id","account_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "locations" ADD CONSTRAINT "locations_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_inventory_settings" ADD CONSTRAINT "store_inventory_settings_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "inventory_levels_store_variant_idx" ON "inventory_levels" USING btree ("store_id","variant_id");--> statement-breakpoint
CREATE INDEX "inventory_movements_variant_idx" ON "inventory_movements" USING btree ("store_id","variant_id","occurred_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "inventory_movements_location_idx" ON "inventory_movements" USING btree ("location_id","occurred_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "inventory_transfers_account_idx" ON "inventory_transfers" USING btree ("account_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "location_stores_store_idx" ON "location_stores" USING btree ("store_id");--> statement-breakpoint
CREATE INDEX "locations_account_idx" ON "locations" USING btree ("account_id");--> statement-breakpoint
CREATE POLICY "tenant_account_isolation" ON "inventory_levels" AS PERMISSIVE FOR ALL TO public USING ("inventory_levels"."account_id" = nullif(current_setting('app.account_id', true), '')::uuid) WITH CHECK ("inventory_levels"."account_id" = nullif(current_setting('app.account_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_account_read" ON "inventory_movements" AS PERMISSIVE FOR SELECT TO public USING ("inventory_movements"."account_id" = nullif(current_setting('app.account_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_account_append" ON "inventory_movements" AS PERMISSIVE FOR INSERT TO public WITH CHECK ("inventory_movements"."account_id" = nullif(current_setting('app.account_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_account_isolation" ON "inventory_transfer_lines" AS PERMISSIVE FOR ALL TO public USING ("inventory_transfer_lines"."account_id" = nullif(current_setting('app.account_id', true), '')::uuid) WITH CHECK ("inventory_transfer_lines"."account_id" = nullif(current_setting('app.account_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_account_isolation" ON "inventory_transfers" AS PERMISSIVE FOR ALL TO public USING ("inventory_transfers"."account_id" = nullif(current_setting('app.account_id', true), '')::uuid) WITH CHECK ("inventory_transfers"."account_id" = nullif(current_setting('app.account_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_account_isolation" ON "location_stores" AS PERMISSIVE FOR ALL TO public USING ("location_stores"."account_id" = nullif(current_setting('app.account_id', true), '')::uuid) WITH CHECK ("location_stores"."account_id" = nullif(current_setting('app.account_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_account_isolation" ON "locations" AS PERMISSIVE FOR ALL TO public USING ("locations"."account_id" = nullif(current_setting('app.account_id', true), '')::uuid) WITH CHECK ("locations"."account_id" = nullif(current_setting('app.account_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_store_isolation" ON "store_inventory_settings" AS PERMISSIVE FOR ALL TO public USING ("store_inventory_settings"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid) WITH CHECK ("store_inventory_settings"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid);