-- P4-07a: the order shipments under forced row-level security (the owner too).
ALTER TABLE "order_fulfillments" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "order_fulfillment_lines" FORCE ROW LEVEL SECURITY;
