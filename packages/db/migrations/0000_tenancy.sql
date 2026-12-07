CREATE TABLE "accounts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "accounts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "stores" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"account_id" uuid NOT NULL,
	"name" text NOT NULL,
	"subdomain" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "stores" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "stores" ADD CONSTRAINT "stores_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "stores_account_id_idx" ON "stores" USING btree ("account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "stores_subdomain_unique" ON "stores" USING btree ("subdomain");--> statement-breakpoint
CREATE POLICY "tenant_account_isolation" ON "accounts" AS PERMISSIVE FOR ALL TO public USING ("accounts"."id" = nullif(current_setting('app.account_id', true), '')::uuid) WITH CHECK ("accounts"."id" = nullif(current_setting('app.account_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_account_isolation" ON "stores" AS PERMISSIVE FOR ALL TO public USING ("stores"."account_id" = nullif(current_setting('app.account_id', true), '')::uuid) WITH CHECK ("stores"."account_id" = nullif(current_setting('app.account_id', true), '')::uuid);