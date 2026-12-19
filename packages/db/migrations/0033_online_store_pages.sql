CREATE TABLE "store_pages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"handle" text NOT NULL,
	"template" text DEFAULT 'page' NOT NULL,
	"title" jsonb NOT NULL,
	"body_html" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"seo_title" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"seo_description" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"published" boolean DEFAULT true NOT NULL,
	"publish_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid
);
--> statement-breakpoint
ALTER TABLE "store_pages" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "store_pages" ADD CONSTRAINT "store_pages_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "store_pages_store_handle_idx" ON "store_pages" USING btree ("store_id","handle");--> statement-breakpoint
CREATE INDEX "store_pages_store_updated_idx" ON "store_pages" USING btree ("store_id","updated_at");--> statement-breakpoint
CREATE POLICY "tenant_store_isolation" ON "store_pages" AS PERMISSIVE FOR ALL TO public USING ("store_pages"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid) WITH CHECK ("store_pages"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "public_store_read" ON "store_pages" AS PERMISSIVE FOR SELECT TO public USING ("store_pages"."store_id" = nullif(current_setting('app.public_store_id', true), '')::uuid and ("store_pages"."published" and ("store_pages"."publish_at" is null or "store_pages"."publish_at" <= now())));