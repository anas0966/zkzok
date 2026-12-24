CREATE TABLE "cart_checkouts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"cart_id" uuid,
	"email" text,
	"phone" text,
	"first_name" text DEFAULT '' NOT NULL,
	"last_name" text DEFAULT '' NOT NULL,
	"locale" text DEFAULT 'ar' NOT NULL,
	"market" text,
	"currency" text NOT NULL,
	"subtotal" integer NOT NULL,
	"item_count" integer NOT NULL,
	"recovery_token_hash" text NOT NULL,
	"contact_updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reminder_sent_at" timestamp with time zone,
	"reminder_channel" text,
	"order_id" uuid,
	"order_number" integer,
	"order_total" integer,
	"ordered_at" timestamp with time zone,
	"recovered" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cart_checkouts_cart_id_unique" UNIQUE("cart_id"),
	CONSTRAINT "cart_checkouts_recovery_token_hash_unique" UNIQUE("recovery_token_hash"),
	CONSTRAINT "cart_checkouts_store_number_key" UNIQUE("store_id","number"),
	CONSTRAINT "cart_checkouts_contact" CHECK ("cart_checkouts"."email" is not null or "cart_checkouts"."phone" is not null)
);
--> statement-breakpoint
ALTER TABLE "cart_checkouts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "cart_reminder_opt_outs" (
	"store_id" uuid NOT NULL,
	"contact_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cart_reminder_opt_outs_store_id_contact_hash_pk" PRIMARY KEY("store_id","contact_hash")
);
--> statement-breakpoint
ALTER TABLE "cart_reminder_opt_outs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "store_cart_recovery" (
	"store_id" uuid PRIMARY KEY NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"delay_hours" integer DEFAULT 1 NOT NULL,
	"last_checkout_number" integer DEFAULT 1000 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "store_cart_recovery_delay" CHECK ("store_cart_recovery"."delay_hours" in (1, 6, 24))
);
--> statement-breakpoint
ALTER TABLE "store_cart_recovery" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "cart_checkouts" ADD CONSTRAINT "cart_checkouts_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cart_checkouts" ADD CONSTRAINT "cart_checkouts_cart_id_carts_id_fk" FOREIGN KEY ("cart_id") REFERENCES "public"."carts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cart_reminder_opt_outs" ADD CONSTRAINT "cart_reminder_opt_outs_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_cart_recovery" ADD CONSTRAINT "store_cart_recovery_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cart_checkouts_store_created_idx" ON "cart_checkouts" USING btree ("store_id","created_at");--> statement-breakpoint
CREATE POLICY "tenant_store_isolation" ON "cart_checkouts" AS PERMISSIVE FOR ALL TO public USING ("cart_checkouts"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid) WITH CHECK ("cart_checkouts"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_store_isolation" ON "cart_reminder_opt_outs" AS PERMISSIVE FOR ALL TO public USING ("cart_reminder_opt_outs"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid) WITH CHECK ("cart_reminder_opt_outs"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_store_isolation" ON "store_cart_recovery" AS PERMISSIVE FOR ALL TO public USING ("store_cart_recovery"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid) WITH CHECK ("store_cart_recovery"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid);