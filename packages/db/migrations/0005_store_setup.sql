CREATE TABLE "account_members" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"account_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "account_members" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "store_subdomains" (
	"subdomain" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "industry" text NOT NULL;--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "country" text NOT NULL;--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "selling_stage" text NOT NULL;--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "setup_step" text DEFAULT 'markets' NOT NULL;--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "languages" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "default_language" text;--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "currencies" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "default_currency" text;--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "primary_market" text;--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "other_markets" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "plan" text;--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "billing_interval" text;--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "trial_ends_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "created_by" uuid;--> statement-breakpoint
ALTER TABLE "account_members" ADD CONSTRAINT "account_members_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "account_members_account_user_unique" ON "account_members" USING btree ("account_id","user_id");--> statement-breakpoint
CREATE INDEX "account_members_user_id_idx" ON "account_members" USING btree ("user_id");--> statement-breakpoint
CREATE POLICY "tenant_account_isolation" ON "account_members" AS PERMISSIVE FOR ALL TO public USING ("account_members"."account_id" = nullif(current_setting('app.account_id', true), '')::uuid) WITH CHECK ("account_members"."account_id" = nullif(current_setting('app.account_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_user_self_read" ON "account_members" AS PERMISSIVE FOR SELECT TO public USING ("account_members"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid);