CREATE TABLE "store_access" (
	"store_id" uuid PRIMARY KEY NOT NULL,
	"password_hash" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "store_access" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "store_preferences" (
	"store_id" uuid PRIMARY KEY NOT NULL,
	"home_title" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"home_description" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"share_image_id" uuid,
	"password_enabled" boolean DEFAULT false NOT NULL,
	"password_message" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"auto_redirect" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid
);
--> statement-breakpoint
ALTER TABLE "store_preferences" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "store_redirect_hits" (
	"store_id" uuid NOT NULL,
	"redirect_id" uuid NOT NULL,
	"day" date NOT NULL,
	"hits" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "store_redirect_hits_redirect_id_day_pk" PRIMARY KEY("redirect_id","day")
);
--> statement-breakpoint
ALTER TABLE "store_redirect_hits" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "store_redirects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"from_path" text NOT NULL,
	"to_path" text NOT NULL,
	"source" text DEFAULT 'manual' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "store_redirects" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "store_access" ADD CONSTRAINT "store_access_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_preferences" ADD CONSTRAINT "store_preferences_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_redirect_hits" ADD CONSTRAINT "store_redirect_hits_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_redirect_hits" ADD CONSTRAINT "store_redirect_hits_redirect_id_store_redirects_id_fk" FOREIGN KEY ("redirect_id") REFERENCES "public"."store_redirects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_redirects" ADD CONSTRAINT "store_redirects_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "store_redirects_store_from_idx" ON "store_redirects" USING btree ("store_id","from_path");--> statement-breakpoint
CREATE INDEX "store_redirects_store_to_idx" ON "store_redirects" USING btree ("store_id","to_path");--> statement-breakpoint
CREATE POLICY "public_share_media_read" ON "media_assets" AS PERMISSIVE FOR SELECT TO public USING ("media_assets"."store_id" = nullif(current_setting('app.public_store_id', true), '')::uuid and ("media_assets"."status" = 'ready' and exists (select 1 from "store_preferences" where "store_preferences"."share_image_id" = "media_assets"."id")));--> statement-breakpoint
CREATE POLICY "tenant_store_isolation" ON "store_access" AS PERMISSIVE FOR ALL TO public USING ("store_access"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid) WITH CHECK ("store_access"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_store_isolation" ON "store_preferences" AS PERMISSIVE FOR ALL TO public USING ("store_preferences"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid) WITH CHECK ("store_preferences"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "public_store_read" ON "store_preferences" AS PERMISSIVE FOR SELECT TO public USING ("store_preferences"."store_id" = nullif(current_setting('app.public_store_id', true), '')::uuid and (true));--> statement-breakpoint
CREATE POLICY "tenant_store_isolation" ON "store_redirect_hits" AS PERMISSIVE FOR ALL TO public USING ("store_redirect_hits"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid) WITH CHECK ("store_redirect_hits"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_store_isolation" ON "store_redirects" AS PERMISSIVE FOR ALL TO public USING ("store_redirects"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid) WITH CHECK ("store_redirects"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "public_store_read" ON "store_redirects" AS PERMISSIVE FOR SELECT TO public USING ("store_redirects"."store_id" = nullif(current_setting('app.public_store_id', true), '')::uuid and (true));