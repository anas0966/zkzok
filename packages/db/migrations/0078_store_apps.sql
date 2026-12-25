CREATE TABLE "store_apps" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"app_id" text NOT NULL,
	"plan_id" text NOT NULL,
	"granted_access" jsonb NOT NULL,
	"installed_by" uuid NOT NULL,
	"installed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"access_approved_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "store_apps" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "store_apps" ADD CONSTRAINT "store_apps_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "store_apps_app_unique" ON "store_apps" USING btree ("store_id","app_id");--> statement-breakpoint
CREATE POLICY "tenant_store_isolation" ON "store_apps" AS PERMISSIVE FOR ALL TO public USING ("store_apps"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid) WITH CHECK ("store_apps"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid);