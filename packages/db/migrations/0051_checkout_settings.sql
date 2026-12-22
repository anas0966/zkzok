CREATE TABLE "store_checkout_settings" (
	"store_id" uuid PRIMARY KEY NOT NULL,
	"customer_accounts" text DEFAULT 'optional' NOT NULL,
	"contact_method" text DEFAULT 'phoneOrEmail' NOT NULL,
	"company_field" text DEFAULT 'hidden' NOT NULL,
	"postal_code_field" text DEFAULT 'optional' NOT NULL,
	"order_notes" boolean DEFAULT true NOT NULL,
	"cod_confirmation" boolean DEFAULT true NOT NULL,
	"cod_confirmation_hours" integer DEFAULT 24 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid
);
--> statement-breakpoint
ALTER TABLE "store_checkout_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "store_payment_settings" (
	"store_id" uuid PRIMARY KEY NOT NULL,
	"cod_enabled" boolean DEFAULT false NOT NULL,
	"bank_transfer_enabled" boolean DEFAULT false NOT NULL,
	"bank_name" text,
	"account_holder" text,
	"iban_sealed" text,
	"iban_last4" text,
	"cliq_alias" text,
	"bank_transfer_cancel_days" integer DEFAULT 3 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid
);
--> statement-breakpoint
ALTER TABLE "store_payment_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "store_checkout_settings" ADD CONSTRAINT "store_checkout_settings_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_payment_settings" ADD CONSTRAINT "store_payment_settings_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "tenant_store_isolation" ON "store_checkout_settings" AS PERMISSIVE FOR ALL TO public USING ("store_checkout_settings"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid) WITH CHECK ("store_checkout_settings"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_store_isolation" ON "store_payment_settings" AS PERMISSIVE FOR ALL TO public USING ("store_payment_settings"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid) WITH CHECK ("store_payment_settings"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid);