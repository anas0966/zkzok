CREATE TABLE "storefront_changes" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "storefront_changes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "storefront_changes_store_idx" ON "storefront_changes" USING btree ("store_id","id");