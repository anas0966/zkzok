-- P4-05a: the order tables under forced row-level security (the owner too).
ALTER TABLE "orders" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "order_lines" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "order_allocations" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "order_confirmation_codes" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "store_order_counters" FORCE ROW LEVEL SECURITY;
