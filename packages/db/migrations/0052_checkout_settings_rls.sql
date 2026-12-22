-- P4-03b: the checkout settings under forced row-level security (the owner too).
ALTER TABLE "store_payment_settings" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "store_checkout_settings" FORCE ROW LEVEL SECURITY;
