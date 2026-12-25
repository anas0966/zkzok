CREATE TABLE "store_verifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"business_type" text,
	"country" text,
	"legal_name" text,
	"registration_number" text,
	"tax_number" text,
	"industry" text,
	"monthly_sales" text,
	"review_note" text,
	"submitted_at" timestamp with time zone,
	"verified_at" timestamp with time zone,
	"recheck_due_at" timestamp with time zone,
	"order_limit_starts_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "store_verifications" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "verification_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"file_name" text NOT NULL,
	"content_type" text NOT NULL,
	"byte_size" integer NOT NULL,
	"storage_key" text NOT NULL,
	"status" text DEFAULT 'uploading' NOT NULL,
	"rejection_reason" text,
	"uploaded_at" timestamp with time zone,
	"reviewed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "verification_documents" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "verification_owners" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"full_name" text NOT NULL,
	"role" text NOT NULL,
	"ownership_percent" integer DEFAULT 0 NOT NULL,
	"nationality" text NOT NULL,
	"identity_status" text DEFAULT 'notStarted' NOT NULL,
	"identity_check_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "verification_owners" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "store_verifications" ADD CONSTRAINT "store_verifications_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "verification_documents" ADD CONSTRAINT "verification_documents_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "verification_owners" ADD CONSTRAINT "verification_owners_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "store_verifications_store_unique" ON "store_verifications" USING btree ("store_id");--> statement-breakpoint
CREATE UNIQUE INDEX "verification_documents_kind_unique" ON "verification_documents" USING btree ("store_id","kind");--> statement-breakpoint
CREATE INDEX "verification_owners_store_idx" ON "verification_owners" USING btree ("store_id");--> statement-breakpoint
CREATE UNIQUE INDEX "verification_owners_check_unique" ON "verification_owners" USING btree ("identity_check_id");--> statement-breakpoint
CREATE POLICY "tenant_store_isolation" ON "store_verifications" AS PERMISSIVE FOR ALL TO public USING ("store_verifications"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid) WITH CHECK ("store_verifications"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_store_isolation" ON "verification_documents" AS PERMISSIVE FOR ALL TO public USING ("verification_documents"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid) WITH CHECK ("verification_documents"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_store_isolation" ON "verification_owners" AS PERMISSIVE FOR ALL TO public USING ("verification_owners"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid) WITH CHECK ("verification_owners"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid);