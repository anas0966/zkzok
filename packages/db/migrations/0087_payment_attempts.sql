CREATE TABLE "payment_attempts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"store_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"attempt" integer NOT NULL,
	"app_id" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"provider_ref" text,
	"amount" integer NOT NULL,
	"currency" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"failure_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_attempts_order_attempt_unique" UNIQUE("store_id","order_id","attempt"),
	CONSTRAINT "payment_attempts_idempotency_unique" UNIQUE("idempotency_key"),
	CONSTRAINT "payment_attempts_provider_ref_unique" UNIQUE("app_id","provider_ref"),
	CONSTRAINT "payment_attempts_amount_check" CHECK ("payment_attempts"."amount" > 0),
	CONSTRAINT "payment_attempts_status_check" CHECK ("payment_attempts"."status" in ('pending', 'requiresAction', 'succeeded', 'failed', 'canceled'))
);
--> statement-breakpoint
ALTER TABLE "payment_attempts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "payment_events" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"store_id" uuid NOT NULL,
	"app_id" text NOT NULL,
	"event_id" text NOT NULL,
	"type" text NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_events_app_event_unique" UNIQUE("app_id","event_id")
);
--> statement-breakpoint
ALTER TABLE "payment_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "payment_refunds" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"store_id" uuid NOT NULL,
	"attempt_id" uuid NOT NULL,
	"order_refund_id" uuid,
	"idempotency_key" text NOT NULL,
	"provider_ref" text,
	"amount" integer NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_refunds_idempotency_unique" UNIQUE("idempotency_key"),
	CONSTRAINT "payment_refunds_amount_check" CHECK ("payment_refunds"."amount" > 0),
	CONSTRAINT "payment_refunds_status_check" CHECK ("payment_refunds"."status" in ('pending', 'succeeded', 'failed'))
);
--> statement-breakpoint
ALTER TABLE "payment_refunds" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "payment_refunds" ADD CONSTRAINT "payment_refunds_attempt_id_payment_attempts_id_fk" FOREIGN KEY ("attempt_id") REFERENCES "public"."payment_attempts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payment_attempts_order_idx" ON "payment_attempts" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "payment_refunds_provider_ref_idx" ON "payment_refunds" USING btree ("provider_ref");--> statement-breakpoint
CREATE POLICY "tenant_store_isolation" ON "payment_attempts" AS PERMISSIVE FOR ALL TO public USING ("payment_attempts"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid) WITH CHECK ("payment_attempts"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_store_isolation" ON "payment_events" AS PERMISSIVE FOR ALL TO public USING ("payment_events"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid) WITH CHECK ("payment_events"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_store_isolation" ON "payment_refunds" AS PERMISSIVE FOR ALL TO public USING ("payment_refunds"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid) WITH CHECK ("payment_refunds"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid);--> statement-breakpoint
-- FORCE ROW LEVEL SECURITY for the payments' tables (see 0001).
ALTER TABLE "payment_attempts" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "payment_events" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "payment_refunds" FORCE ROW LEVEL SECURITY;
