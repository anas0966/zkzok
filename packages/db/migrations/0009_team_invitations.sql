CREATE TABLE "team_invitation_stores" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"invitation_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"store_id" uuid NOT NULL,
	"role_id" uuid NOT NULL
);
--> statement-breakpoint
ALTER TABLE "team_invitation_stores" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "team_invitations" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"account_id" uuid NOT NULL,
	"email" text NOT NULL,
	"name" text,
	"invited_by_user_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"two_factor_required" boolean DEFAULT false NOT NULL,
	"locale" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"accepted_at" timestamp with time zone,
	"revoked_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "team_invitations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "account_members" ADD COLUMN "two_factor_required" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "team_invitation_stores" ADD CONSTRAINT "team_invitation_stores_invitation_id_team_invitations_id_fk" FOREIGN KEY ("invitation_id") REFERENCES "public"."team_invitations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_invitation_stores" ADD CONSTRAINT "team_invitation_stores_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_invitation_stores" ADD CONSTRAINT "team_invitation_stores_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_invitation_stores" ADD CONSTRAINT "team_invitation_stores_role_id_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."roles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_invitations" ADD CONSTRAINT "team_invitations_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "team_invitation_stores_invitation_store_unique" ON "team_invitation_stores" USING btree ("invitation_id","store_id");--> statement-breakpoint
CREATE INDEX "team_invitation_stores_role_id_idx" ON "team_invitation_stores" USING btree ("role_id");--> statement-breakpoint
CREATE UNIQUE INDEX "team_invitations_token_hash_unique" ON "team_invitations" USING btree ("token_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "team_invitations_pending_email_unique" ON "team_invitations" USING btree ("account_id","email") WHERE "team_invitations"."accepted_at" is null and "team_invitations"."revoked_at" is null;--> statement-breakpoint
CREATE INDEX "team_invitations_account_id_idx" ON "team_invitations" USING btree ("account_id");--> statement-breakpoint
CREATE POLICY "tenant_account_isolation" ON "team_invitation_stores" AS PERMISSIVE FOR ALL TO public USING ("team_invitation_stores"."account_id" = nullif(current_setting('app.account_id', true), '')::uuid) WITH CHECK ("team_invitation_stores"."account_id" = nullif(current_setting('app.account_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_invitation_read" ON "team_invitation_stores" AS PERMISSIVE FOR SELECT TO public USING (exists (select 1 from team_invitations where team_invitations.id = "team_invitation_stores"."invitation_id"));--> statement-breakpoint
CREATE POLICY "tenant_account_isolation" ON "team_invitations" AS PERMISSIVE FOR ALL TO public USING ("team_invitations"."account_id" = nullif(current_setting('app.account_id', true), '')::uuid) WITH CHECK ("team_invitations"."account_id" = nullif(current_setting('app.account_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_secret_read" ON "team_invitations" AS PERMISSIVE FOR SELECT TO public USING ("team_invitations"."token_hash" = nullif(current_setting('app.secret_hash', true), ''));