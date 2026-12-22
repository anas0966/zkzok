CREATE TABLE "notification_sends" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"purpose" text NOT NULL,
	"channel" text NOT NULL,
	"recipient_hash" text NOT NULL,
	"recipient_mask" text NOT NULL,
	"status" text NOT NULL,
	"provider_message_id" text,
	"error_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_sends_status" CHECK ("notification_sends"."status" in ('sent', 'failed', 'limited'))
);
--> statement-breakpoint
ALTER TABLE "notification_sends" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "notification_sends_recipient_idx" ON "notification_sends" USING btree ("store_id","recipient_hash","purpose","created_at");--> statement-breakpoint
CREATE POLICY "tenant_store_read" ON "notification_sends" AS PERMISSIVE FOR SELECT TO public USING ("notification_sends"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid);