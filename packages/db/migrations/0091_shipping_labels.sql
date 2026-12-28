CREATE TABLE "shipping_events" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"store_id" uuid NOT NULL,
	"app_id" text NOT NULL,
	"event_id" text NOT NULL,
	"type" text NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "shipping_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "order_fulfillments" ADD COLUMN "carrier_app_id" text;--> statement-breakpoint
ALTER TABLE "order_fulfillments" ADD COLUMN "shipment_ref" text;--> statement-breakpoint
ALTER TABLE "order_fulfillments" ADD COLUMN "tracking_url" text;--> statement-breakpoint
ALTER TABLE "order_fulfillments" ADD COLUMN "label_url" text;--> statement-breakpoint
ALTER TABLE "order_fulfillments" ADD COLUMN "label_cost" bigint;--> statement-breakpoint
ALTER TABLE "order_fulfillments" ADD COLUMN "tracking_status" text;--> statement-breakpoint
ALTER TABLE "order_fulfillments" ADD COLUMN "tracking_updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "order_fulfillments" ADD COLUMN "cod_amount" bigint;--> statement-breakpoint
ALTER TABLE "order_fulfillments" ADD COLUMN "remitted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "order_fulfillments" ADD COLUMN "remittance_batch" text;--> statement-breakpoint
ALTER TABLE "order_fulfillments" ADD COLUMN "remitted_amount" bigint;--> statement-breakpoint
CREATE UNIQUE INDEX "shipping_events_event_unique" ON "shipping_events" USING btree ("store_id","app_id","event_id");--> statement-breakpoint
CREATE UNIQUE INDEX "order_fulfillments_shipment_unique" ON "order_fulfillments" USING btree ("store_id","carrier_app_id","shipment_ref") WHERE "order_fulfillments"."shipment_ref" is not null;--> statement-breakpoint
CREATE POLICY "tenant_store_isolation" ON "shipping_events" AS PERMISSIVE FOR ALL TO public USING ("shipping_events"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid) WITH CHECK ("shipping_events"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid);--> statement-breakpoint
-- P5-08: the carriers' events under forced row-level security (the owner too).
ALTER TABLE "shipping_events" FORCE ROW LEVEL SECURITY;
