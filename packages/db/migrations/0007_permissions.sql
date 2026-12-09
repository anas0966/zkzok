CREATE TABLE "roles" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"account_id" uuid NOT NULL,
	"name" text NOT NULL,
	"template" text,
	"permissions" jsonb NOT NULL,
	"limits" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "roles" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "store_role_assignments" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"account_id" uuid NOT NULL,
	"store_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "store_role_assignments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "roles" ADD CONSTRAINT "roles_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_role_assignments" ADD CONSTRAINT "store_role_assignments_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_role_assignments" ADD CONSTRAINT "store_role_assignments_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_role_assignments" ADD CONSTRAINT "store_role_assignments_role_id_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."roles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "roles_account_name_unique" ON "roles" USING btree ("account_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "roles_account_template_unique" ON "roles" USING btree ("account_id","template");--> statement-breakpoint
CREATE UNIQUE INDEX "store_role_assignments_store_user_unique" ON "store_role_assignments" USING btree ("store_id","user_id");--> statement-breakpoint
CREATE INDEX "store_role_assignments_user_id_idx" ON "store_role_assignments" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "store_role_assignments_role_id_idx" ON "store_role_assignments" USING btree ("role_id");--> statement-breakpoint
CREATE POLICY "tenant_account_isolation" ON "roles" AS PERMISSIVE FOR ALL TO public USING ("roles"."account_id" = nullif(current_setting('app.account_id', true), '')::uuid) WITH CHECK ("roles"."account_id" = nullif(current_setting('app.account_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_account_isolation" ON "store_role_assignments" AS PERMISSIVE FOR ALL TO public USING ("store_role_assignments"."account_id" = nullif(current_setting('app.account_id', true), '')::uuid) WITH CHECK ("store_role_assignments"."account_id" = nullif(current_setting('app.account_id', true), '')::uuid);