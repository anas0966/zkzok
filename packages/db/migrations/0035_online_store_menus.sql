CREATE TABLE "store_menus" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"handle" text NOT NULL,
	"title" jsonb NOT NULL,
	"placement" text DEFAULT 'none' NOT NULL,
	"items" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid
);
--> statement-breakpoint
ALTER TABLE "store_menus" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "store_menus" ADD CONSTRAINT "store_menus_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "store_menus_store_handle_idx" ON "store_menus" USING btree ("store_id","handle");--> statement-breakpoint
CREATE POLICY "tenant_store_isolation" ON "store_menus" AS PERMISSIVE FOR ALL TO public USING ("store_menus"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid) WITH CHECK ("store_menus"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "public_store_read" ON "store_menus" AS PERMISSIVE FOR SELECT TO public USING ("store_menus"."store_id" = nullif(current_setting('app.public_store_id', true), '')::uuid and (true));