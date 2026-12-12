CREATE TABLE "background_jobs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"store_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"progress_done" integer DEFAULT 0 NOT NULL,
	"progress_total" integer,
	"result" jsonb,
	"error" text,
	"workflow_id" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "background_jobs_status_check" CHECK ("background_jobs"."status" in ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
	CONSTRAINT "background_jobs_kind_check" CHECK ("background_jobs"."kind" in ('media_cleanup')),
	CONSTRAINT "background_jobs_progress_check" CHECK ("background_jobs"."progress_done" >= 0 and coalesce("background_jobs"."progress_total", 0) >= 0)
);
--> statement-breakpoint
ALTER TABLE "background_jobs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "background_jobs" ADD CONSTRAINT "background_jobs_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "background_jobs_store_created_idx" ON "background_jobs" USING btree ("store_id","created_at");--> statement-breakpoint
CREATE POLICY "tenant_store_isolation" ON "background_jobs" AS PERMISSIVE FOR ALL TO public USING ("background_jobs"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid) WITH CHECK ("background_jobs"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid);