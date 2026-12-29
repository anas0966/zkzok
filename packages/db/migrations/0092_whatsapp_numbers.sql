CREATE TABLE "whatsapp_templates" (
	"store_id" uuid NOT NULL,
	"name" text NOT NULL,
	"language" text NOT NULL,
	"category" text NOT NULL,
	"meta_template_id" text,
	"status" text NOT NULL,
	"reason" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "whatsapp_templates_store_id_name_language_pk" PRIMARY KEY("store_id","name","language"),
	CONSTRAINT "whatsapp_templates_status" CHECK ("whatsapp_templates"."status" in ('pending', 'approved', 'rejected', 'paused', 'disabled', 'failed'))
);
--> statement-breakpoint
ALTER TABLE "whatsapp_templates" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "notification_sends" ADD COLUMN "delivery_status" text;--> statement-breakpoint
ALTER TABLE "notification_sends" ADD COLUMN "delivery_error" text;--> statement-breakpoint
ALTER TABLE "notification_sends" ADD COLUMN "delivery_updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "whatsapp_templates" ADD CONSTRAINT "whatsapp_templates_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "whatsapp_templates_meta_idx" ON "whatsapp_templates" USING btree ("meta_template_id");--> statement-breakpoint
CREATE UNIQUE INDEX "app_connections_whatsapp_account_unique" ON "app_connections" USING btree ("webhook_id") WHERE "app_connections"."app_id" = 'whatsapp';--> statement-breakpoint
CREATE INDEX "notification_sends_provider_idx" ON "notification_sends" USING btree ("provider_message_id");--> statement-breakpoint
ALTER TABLE "notification_sends" ADD CONSTRAINT "notification_sends_delivery_status" CHECK ("notification_sends"."delivery_status" in ('delivered', 'read', 'failed'));--> statement-breakpoint
CREATE POLICY "tenant_store_isolation" ON "whatsapp_templates" AS PERMISSIVE FOR ALL TO public USING ("whatsapp_templates"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid) WITH CHECK ("whatsapp_templates"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE "whatsapp_templates" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- Meta's webhook carries a store's WhatsApp account, not the store (P5-10): the signature is
-- checked first, then this finds the one store that connected the account.
CREATE FUNCTION find_whatsapp_store(account text) RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT c.store_id FROM public.app_connections c
  WHERE c.app_id = 'whatsapp' AND c.webhook_id = account;
$$;--> statement-breakpoint
-- A WhatsApp message's status from Meta's webhook, by its id (`wamid`), whichever number sent
-- it: it only moves forward (delivered, then read), and a failure is final.
CREATE FUNCTION record_whatsapp_delivery(message_id text, new_status text, failure text,
    reported_at timestamptz) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  changed integer;
BEGIN
  IF new_status NOT IN ('delivered', 'read', 'failed') THEN
    RETURN 0;
  END IF;
  UPDATE public.notification_sends s
    SET delivery_status = new_status, delivery_error = left(failure, 100),
      delivery_updated_at = reported_at
    WHERE s.provider_message_id = message_id AND s.channel = 'whatsapp' AND s.status = 'sent'
      AND coalesce(s.delivery_status, '') <> 'failed'
      AND (s.delivery_status IS NULL OR new_status = 'failed'
        OR (s.delivery_status = 'delivered' AND new_status = 'read'));
  GET DIAGNOSTICS changed = ROW_COUNT;
  RETURN changed;
END;
$$;
