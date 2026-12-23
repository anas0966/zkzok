-- P4-07b: returns and refunds under forced row-level security (the owner too).
ALTER TABLE "order_returns" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "order_return_lines" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "order_refunds" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "order_refund_lines" FORCE ROW LEVEL SECURITY;
