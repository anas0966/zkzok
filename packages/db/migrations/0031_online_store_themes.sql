CREATE TABLE "theme_drafts" (
	"store_id" uuid PRIMARY KEY NOT NULL,
	"theme" text DEFAULT 'default' NOT NULL,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid
);
--> statement-breakpoint
ALTER TABLE "theme_drafts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "theme_version_media" (
	"store_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"media_id" uuid NOT NULL,
	CONSTRAINT "theme_version_media_store_id_version_media_id_pk" PRIMARY KEY("store_id","version","media_id")
);
--> statement-breakpoint
ALTER TABLE "theme_version_media" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "theme_versions" (
	"store_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"theme" text NOT NULL,
	"settings" jsonb NOT NULL,
	"published_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_by" uuid,
	CONSTRAINT "theme_versions_store_id_version_pk" PRIMARY KEY("store_id","version")
);
--> statement-breakpoint
ALTER TABLE "theme_versions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "theme_drafts" ADD CONSTRAINT "theme_drafts_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "theme_version_media" ADD CONSTRAINT "theme_version_media_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "theme_version_media" ADD CONSTRAINT "theme_version_media_version_fk" FOREIGN KEY ("store_id","version") REFERENCES "public"."theme_versions"("store_id","version") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "theme_version_media" ADD CONSTRAINT "theme_version_media_media_fk" FOREIGN KEY ("media_id","store_id") REFERENCES "public"."media_assets"("id","store_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "theme_versions" ADD CONSTRAINT "theme_versions_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "theme_version_media_media_idx" ON "theme_version_media" USING btree ("media_id");--> statement-breakpoint
CREATE POLICY "public_theme_media_read" ON "media_assets" AS PERMISSIVE FOR SELECT TO public USING ("media_assets"."store_id" = nullif(current_setting('app.public_store_id', true), '')::uuid and ("media_assets"."status" = 'ready' and exists (select 1 from "theme_version_media" where "theme_version_media"."media_id" = "media_assets"."id")));--> statement-breakpoint
CREATE POLICY "tenant_store_isolation" ON "theme_drafts" AS PERMISSIVE FOR ALL TO public USING ("theme_drafts"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid) WITH CHECK ("theme_drafts"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_store_isolation" ON "theme_version_media" AS PERMISSIVE FOR ALL TO public USING ("theme_version_media"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid) WITH CHECK ("theme_version_media"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "public_store_read" ON "theme_version_media" AS PERMISSIVE FOR SELECT TO public USING ("theme_version_media"."store_id" = nullif(current_setting('app.public_store_id', true), '')::uuid and (true));--> statement-breakpoint
CREATE POLICY "tenant_store_isolation" ON "theme_versions" AS PERMISSIVE FOR ALL TO public USING ("theme_versions"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid) WITH CHECK ("theme_versions"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "public_store_read" ON "theme_versions" AS PERMISSIVE FOR SELECT TO public USING ("theme_versions"."store_id" = nullif(current_setting('app.public_store_id', true), '')::uuid and (true));