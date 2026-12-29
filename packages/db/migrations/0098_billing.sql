CREATE TABLE "billing_charges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"invoice_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"attempt" integer NOT NULL,
	"idempotency_key" text NOT NULL,
	"gateway" text NOT NULL,
	"gateway_ref" text,
	"status" text NOT NULL,
	"decline_code" text,
	"action_url" text,
	"amount_cents" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "billing_charges" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "billing_invoice_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"invoice_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"amount_cents" integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE "billing_invoice_lines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "billing_invoices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"number" text NOT NULL,
	"account_id" uuid NOT NULL,
	"store_id" uuid NOT NULL,
	"status" text NOT NULL,
	"currency" text DEFAULT 'USD' NOT NULL,
	"total_cents" integer NOT NULL,
	"period_start" timestamp with time zone NOT NULL,
	"period_end" timestamp with time zone NOT NULL,
	"failed_at" timestamp with time zone,
	"dunning_steps" integer DEFAULT 0 NOT NULL,
	"paid_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "billing_invoices" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "billing_payment_methods" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"gateway" text NOT NULL,
	"customer_ref" text NOT NULL,
	"method_ref" text NOT NULL,
	"brand" text NOT NULL,
	"last4" text NOT NULL,
	"exp_month" integer NOT NULL,
	"exp_year" integer NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "billing_payment_methods" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "billing_plans" (
	"id" text PRIMARY KEY NOT NULL,
	"monthly_cents" integer NOT NULL,
	"yearly_cents" integer NOT NULL,
	"trial_days" integer NOT NULL,
	"staff_seats" integer,
	"locations" integer,
	"draft" jsonb,
	"published_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "billing_plans" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "store_subscriptions" (
	"store_id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"plan_id" text NOT NULL,
	"period" text NOT NULL,
	"status" text NOT NULL,
	"price_cents" integer NOT NULL,
	"price_locked_until" timestamp with time zone NOT NULL,
	"trial_ends_at" timestamp with time zone,
	"period_start" timestamp with time zone,
	"period_end" timestamp with time zone,
	"cancel_at_period_end" boolean DEFAULT false NOT NULL,
	"pause_at_period_end" boolean DEFAULT false NOT NULL,
	"payment_method_id" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "store_subscriptions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "locked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "lock_reason" text;--> statement-breakpoint
ALTER TABLE "billing_charges" ADD CONSTRAINT "billing_charges_invoice_id_billing_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."billing_invoices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_charges" ADD CONSTRAINT "billing_charges_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_invoice_lines" ADD CONSTRAINT "billing_invoice_lines_invoice_id_billing_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."billing_invoices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_invoice_lines" ADD CONSTRAINT "billing_invoice_lines_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_invoices" ADD CONSTRAINT "billing_invoices_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_invoices" ADD CONSTRAINT "billing_invoices_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_payment_methods" ADD CONSTRAINT "billing_payment_methods_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_subscriptions" ADD CONSTRAINT "store_subscriptions_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_subscriptions" ADD CONSTRAINT "store_subscriptions_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_subscriptions" ADD CONSTRAINT "store_subscriptions_payment_method_id_billing_payment_methods_id_fk" FOREIGN KEY ("payment_method_id") REFERENCES "public"."billing_payment_methods"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "billing_charges_key_idx" ON "billing_charges" USING btree ("idempotency_key");--> statement-breakpoint
CREATE INDEX "billing_charges_invoice_idx" ON "billing_charges" USING btree ("invoice_id");--> statement-breakpoint
CREATE INDEX "billing_invoice_lines_invoice_idx" ON "billing_invoice_lines" USING btree ("invoice_id");--> statement-breakpoint
CREATE UNIQUE INDEX "billing_invoices_number_idx" ON "billing_invoices" USING btree ("number");--> statement-breakpoint
CREATE INDEX "billing_invoices_store_idx" ON "billing_invoices" USING btree ("store_id","created_at");--> statement-breakpoint
CREATE INDEX "billing_invoices_account_idx" ON "billing_invoices" USING btree ("account_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "billing_payment_methods_ref_idx" ON "billing_payment_methods" USING btree ("gateway","method_ref");--> statement-breakpoint
CREATE INDEX "billing_payment_methods_account_idx" ON "billing_payment_methods" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "store_subscriptions_account_idx" ON "store_subscriptions" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "store_subscriptions_due_idx" ON "store_subscriptions" USING btree ("status","period_end","trial_ends_at");--> statement-breakpoint
CREATE POLICY "tenant_account_isolation" ON "billing_charges" AS PERMISSIVE FOR ALL TO public USING ("billing_charges"."account_id" = nullif(current_setting('app.account_id', true), '')::uuid) WITH CHECK ("billing_charges"."account_id" = nullif(current_setting('app.account_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_account_isolation" ON "billing_invoice_lines" AS PERMISSIVE FOR ALL TO public USING ("billing_invoice_lines"."account_id" = nullif(current_setting('app.account_id', true), '')::uuid) WITH CHECK ("billing_invoice_lines"."account_id" = nullif(current_setting('app.account_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_account_isolation" ON "billing_invoices" AS PERMISSIVE FOR ALL TO public USING ("billing_invoices"."account_id" = nullif(current_setting('app.account_id', true), '')::uuid) WITH CHECK ("billing_invoices"."account_id" = nullif(current_setting('app.account_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_account_isolation" ON "billing_payment_methods" AS PERMISSIVE FOR ALL TO public USING ("billing_payment_methods"."account_id" = nullif(current_setting('app.account_id', true), '')::uuid) WITH CHECK ("billing_payment_methods"."account_id" = nullif(current_setting('app.account_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "billing_plans_read" ON "billing_plans" AS PERMISSIVE FOR SELECT TO public USING (true);--> statement-breakpoint
CREATE POLICY "tenant_account_isolation" ON "store_subscriptions" AS PERMISSIVE FOR ALL TO public USING ("store_subscriptions"."account_id" = nullif(current_setting('app.account_id', true), '')::uuid) WITH CHECK ("store_subscriptions"."account_id" = nullif(current_setting('app.account_id', true), '')::uuid);--> statement-breakpoint
-- FORCE ROW LEVEL SECURITY: the owner too goes through the policies (ADR-0014).
ALTER TABLE "billing_plans" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "billing_payment_methods" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "store_subscriptions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "billing_invoices" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "billing_invoice_lines" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "billing_charges" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- The worker's functions below read subscriptions across accounts, as the owner (P5-12).
CREATE POLICY "store_subscriptions_owner" ON "store_subscriptions" AS PERMISSIVE FOR SELECT
  USING (current_user = (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = 'public.store_subscriptions'::regclass));--> statement-breakpoint
-- Plans are written only as the owner: these seeds, and the platform's functions (screen 130).
CREATE POLICY "billing_plans_owner" ON "billing_plans" AS PERMISSIVE FOR ALL
  USING (current_user = (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = 'public.billing_plans'::regclass))
  WITH CHECK (current_user = (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = 'public.billing_plans'::regclass));--> statement-breakpoint
-- Invoice numbers are the platform's own sequence (`INV-2026-011`).
CREATE SEQUENCE "billing_invoice_number_seq";--> statement-breakpoint
-- The plans of screen 05 (P1-04's STORE_PLANS): yearly is twelve months less 20%; the pause
-- plan is only what a paused store pays. Limits: staff with access to a store, and its
-- linked locations (NULL is unlimited).
INSERT INTO "billing_plans" ("id", "monthly_cents", "yearly_cents", "trial_days", "staff_seats", "locations") VALUES
  ('basic', 2900, 27840, 14, 1, 2),
  ('pro', 7900, 75840, 14, 15, 5),
  ('advanced', 29900, 287040, 14, NULL, 10),
  ('pause', 900, 10800, 0, NULL, NULL);--> statement-breakpoint
-- Stores whose setup is done and that have no subscription yet (at most 500 a pass).
CREATE FUNCTION list_unsubscribed_stores() RETURNS TABLE (store_id uuid, account_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT s.id, s.account_id FROM public.stores s
  WHERE s.setup_step = 'done' AND s.archived_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM public.store_subscriptions x WHERE x.store_id = s.id)
  ORDER BY s.created_at LIMIT 500;
$$;--> statement-breakpoint
-- Subscriptions something is due for: a trial or period that ended, or a charge past due.
CREATE FUNCTION list_due_subscriptions(at timestamptz) RETURNS TABLE (store_id uuid, account_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT x.store_id, x.account_id FROM public.store_subscriptions x
  WHERE (x.status = 'trial' AND x.trial_ends_at <= at)
     OR (x.status IN ('active', 'paused') AND x.period_end <= at)
     OR x.status = 'pastDue'
  ORDER BY x.updated_at LIMIT 500;
$$;
