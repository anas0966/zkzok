CREATE TABLE "payment_app_connections" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"store_id" uuid NOT NULL,
	"app_id" text NOT NULL,
	"mode" text NOT NULL,
	"credentials" text NOT NULL,
	"secret_hint" text NOT NULL,
	"public_key" text,
	"webhook_id" text,
	"webhook_secret" text,
	"status" text DEFAULT 'connected' NOT NULL,
	"problem" text,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"connected_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_app_connections_app_unique" UNIQUE("store_id","app_id"),
	CONSTRAINT "payment_app_connections_mode_check" CHECK ("payment_app_connections"."mode" in ('test', 'live')),
	CONSTRAINT "payment_app_connections_status_check" CHECK ("payment_app_connections"."status" in ('connected', 'error'))
);
--> statement-breakpoint
ALTER TABLE "payment_app_connections" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_store_isolation" ON "payment_app_connections" AS PERMISSIVE FOR ALL TO public USING ("payment_app_connections"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid) WITH CHECK ("payment_app_connections"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid);--> statement-breakpoint
-- FORCE ROW LEVEL SECURITY for the merchants' keys (see 0001).
ALTER TABLE "payment_app_connections" FORCE ROW LEVEL SECURITY;
