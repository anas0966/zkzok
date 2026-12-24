CREATE TABLE "member_alert_preferences" (
	"store_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"alert" text NOT NULL,
	"enabled" boolean NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "member_alert_preferences_store_id_user_id_alert_pk" PRIMARY KEY("store_id","user_id","alert")
);
--> statement-breakpoint
ALTER TABLE "member_alert_preferences" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "message_deliveries" (
	"store_id" uuid NOT NULL,
	"event_id" bigint NOT NULL,
	"message" text NOT NULL,
	"recipient_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "message_deliveries_event_id_message_recipient_hash_pk" PRIMARY KEY("event_id","message","recipient_hash")
);
--> statement-breakpoint
ALTER TABLE "message_deliveries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "store_message_settings" (
	"store_id" uuid NOT NULL,
	"message" text NOT NULL,
	"email_enabled" boolean NOT NULL,
	"whatsapp_enabled" boolean NOT NULL,
	"texts" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "store_message_settings_store_id_message_pk" PRIMARY KEY("store_id","message")
);
--> statement-breakpoint
ALTER TABLE "store_message_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "member_alert_preferences" ADD CONSTRAINT "member_alert_preferences_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_deliveries" ADD CONSTRAINT "message_deliveries_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_message_settings" ADD CONSTRAINT "store_message_settings_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "message_deliveries_store_idx" ON "message_deliveries" USING btree ("store_id","created_at");--> statement-breakpoint
CREATE POLICY "tenant_store_isolation" ON "member_alert_preferences" AS PERMISSIVE FOR ALL TO public USING ("member_alert_preferences"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid) WITH CHECK ("member_alert_preferences"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_store_isolation" ON "message_deliveries" AS PERMISSIVE FOR ALL TO public USING ("message_deliveries"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid) WITH CHECK ("message_deliveries"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_store_isolation" ON "store_message_settings" AS PERMISSIVE FOR ALL TO public USING ("store_message_settings"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid) WITH CHECK ("store_message_settings"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid);