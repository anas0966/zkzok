-- P4-03d: the tax tables under forced row-level security (the owner too).
ALTER TABLE "store_tax_regions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "store_tax_settings" FORCE ROW LEVEL SECURITY;
