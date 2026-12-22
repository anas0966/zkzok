CREATE TABLE "store_sender_domains" (
	"store_id" uuid PRIMARY KEY NOT NULL,
	"domain" text NOT NULL,
	"provider_id" text NOT NULL,
	"dkim_records" jsonb NOT NULL,
	"spf_found" boolean DEFAULT false NOT NULL,
	"dkim_found" boolean DEFAULT false NOT NULL,
	"dmarc_found" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"checked_at" timestamp with time zone,
	"check_until" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "store_sender_domains" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "store_sender_domains" ADD CONSTRAINT "store_sender_domains_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "tenant_store_isolation" ON "store_sender_domains" AS PERMISSIVE FOR ALL TO public USING ("store_sender_domains"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid) WITH CHECK ("store_sender_domains"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid);