CREATE TABLE "order_allocations" (
	"order_line_id" uuid NOT NULL,
	"store_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"quantity" integer NOT NULL,
	CONSTRAINT "order_allocations_quantity_check" CHECK ("order_allocations"."quantity" > 0)
);
--> statement-breakpoint
ALTER TABLE "order_allocations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "order_confirmation_codes" (
	"order_id" uuid PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"code_hash" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"channel" text
);
--> statement-breakpoint
ALTER TABLE "order_confirmation_codes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "order_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"store_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"product_title" text NOT NULL,
	"variant_title" text,
	"quantity" integer NOT NULL,
	"unit_price" bigint NOT NULL,
	"line_total" bigint NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "order_lines_quantity_check" CHECK ("order_lines"."quantity" > 0)
);
--> statement-breakpoint
ALTER TABLE "order_lines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"idempotency_key" text NOT NULL,
	"status" text NOT NULL,
	"payment_method" text NOT NULL,
	"payment_status" text DEFAULT 'pending' NOT NULL,
	"currency" text NOT NULL,
	"subtotal" bigint NOT NULL,
	"shipping" bigint NOT NULL,
	"cod_fee" bigint NOT NULL,
	"tax" bigint NOT NULL,
	"tax_included" boolean NOT NULL,
	"total" bigint NOT NULL,
	"email" text,
	"phone" text NOT NULL,
	"shipping_address" jsonb NOT NULL,
	"shipping_rate" jsonb NOT NULL,
	"note" text,
	"marketing_consent" boolean DEFAULT false NOT NULL,
	"locale" text NOT NULL,
	"tracking_token_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"confirmed_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	CONSTRAINT "orders_tracking_token_hash_unique" UNIQUE("tracking_token_hash"),
	CONSTRAINT "orders_store_number_unique" UNIQUE("store_id","number"),
	CONSTRAINT "orders_store_idempotency_unique" UNIQUE("store_id","idempotency_key"),
	CONSTRAINT "orders_status_check" CHECK ("orders"."status" in ('unconfirmed', 'awaiting_payment', 'confirmed', 'cancelled')),
	CONSTRAINT "orders_payment_method_check" CHECK ("orders"."payment_method" in ('cod', 'bank_transfer')),
	CONSTRAINT "orders_payment_status_check" CHECK ("orders"."payment_status" in ('pending', 'paid')),
	CONSTRAINT "orders_amounts_check" CHECK ("orders"."subtotal" >= 0 and "orders"."shipping" >= 0 and "orders"."cod_fee" >= 0 and "orders"."tax" >= 0 and "orders"."total" >= 0)
);
--> statement-breakpoint
ALTER TABLE "orders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "store_order_counters" (
	"store_id" uuid PRIMARY KEY NOT NULL,
	"last_number" integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE "store_order_counters" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "order_allocations" ADD CONSTRAINT "order_allocations_order_line_id_order_lines_id_fk" FOREIGN KEY ("order_line_id") REFERENCES "public"."order_lines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_allocations" ADD CONSTRAINT "order_allocations_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_confirmation_codes" ADD CONSTRAINT "order_confirmation_codes_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_confirmation_codes" ADD CONSTRAINT "order_confirmation_codes_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_lines" ADD CONSTRAINT "order_lines_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_lines" ADD CONSTRAINT "order_lines_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_order_counters" ADD CONSTRAINT "store_order_counters_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "order_allocations_line_idx" ON "order_allocations" USING btree ("order_line_id");--> statement-breakpoint
CREATE INDEX "order_lines_order_idx" ON "order_lines" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "orders_store_created_idx" ON "orders" USING btree ("store_id","created_at");--> statement-breakpoint
CREATE POLICY "tenant_store_isolation" ON "order_allocations" AS PERMISSIVE FOR ALL TO public USING ("order_allocations"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid) WITH CHECK ("order_allocations"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_store_isolation" ON "order_confirmation_codes" AS PERMISSIVE FOR ALL TO public USING ("order_confirmation_codes"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid) WITH CHECK ("order_confirmation_codes"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_store_isolation" ON "order_lines" AS PERMISSIVE FOR ALL TO public USING ("order_lines"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid) WITH CHECK ("order_lines"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_store_isolation" ON "orders" AS PERMISSIVE FOR ALL TO public USING ("orders"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid) WITH CHECK ("orders"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_store_isolation" ON "store_order_counters" AS PERMISSIVE FOR ALL TO public USING ("store_order_counters"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid) WITH CHECK ("store_order_counters"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid);