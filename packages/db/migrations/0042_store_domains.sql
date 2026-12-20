CREATE TABLE "domain_hostnames" (
	"hostname" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "store_domains" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"store_id" uuid NOT NULL,
	"hostname" text NOT NULL,
	"verification_token" text NOT NULL,
	"ownership_verified" boolean DEFAULT false NOT NULL,
	"routing_verified" boolean DEFAULT false NOT NULL,
	"ssl_status" text DEFAULT 'none' NOT NULL,
	"provider_id" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"checked_at" timestamp with time zone,
	"check_until" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid
);
--> statement-breakpoint
ALTER TABLE "store_domains" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "storefront_changes" ADD COLUMN "hosts" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "primary_host" text;--> statement-breakpoint
ALTER TABLE "store_domains" ADD CONSTRAINT "store_domains_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "store_domains_store_idx" ON "store_domains" USING btree ("store_id");--> statement-breakpoint
CREATE POLICY "tenant_store_isolation" ON "store_domains" AS PERMISSIVE FOR ALL TO public USING ("store_domains"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid) WITH CHECK ("store_domains"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "public_store_read" ON "store_domains" AS PERMISSIVE FOR SELECT TO public USING ("store_domains"."store_id" = nullif(current_setting('app.public_store_id', true), '')::uuid and ("store_domains"."status" = 'active'));