-- P4-03c: the shipping tables under forced row-level security (the owner too).
ALTER TABLE "shipping_profiles" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "shipping_zones" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "shipping_rates" FORCE ROW LEVEL SECURITY;
