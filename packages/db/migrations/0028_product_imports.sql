CREATE TABLE "product_imports" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"store_id" uuid NOT NULL,
	"status" text DEFAULT 'uploaded' NOT NULL,
	"file_name" text NOT NULL,
	"file_type" text NOT NULL,
	"storage_key" text NOT NULL,
	"byte_size" integer NOT NULL,
	"source" text,
	"row_count" integer,
	"columns" jsonb,
	"mapping" jsonb,
	"options" jsonb,
	"counts" jsonb,
	"issues" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"issue_count" integer DEFAULT 0 NOT NULL,
	"done_products" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"job_id" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_imports_status_check" CHECK ("product_imports"."status" in ('uploaded', 'analyzed', 'previewed', 'importing', 'finished')),
	CONSTRAINT "product_imports_file_type_check" CHECK ("product_imports"."file_type" in ('csv', 'xlsx')),
	CONSTRAINT "product_imports_size_check" CHECK ("product_imports"."byte_size" > 0)
);
--> statement-breakpoint
ALTER TABLE "product_imports" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "background_jobs" DROP CONSTRAINT "background_jobs_kind_check";--> statement-breakpoint
ALTER TABLE "product_imports" ADD CONSTRAINT "product_imports_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "background_jobs" ADD CONSTRAINT "background_jobs_kind_check" CHECK ("background_jobs"."kind" in ('media_cleanup', 'product_import'));--> statement-breakpoint
CREATE POLICY "tenant_store_isolation" ON "product_imports" AS PERMISSIVE FOR ALL TO public USING ("product_imports"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid) WITH CHECK ("product_imports"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid);