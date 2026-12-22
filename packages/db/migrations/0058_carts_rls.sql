-- P4-04a: the cart tables under forced row-level security (the owner too).
ALTER TABLE "carts" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "cart_lines" FORCE ROW LEVEL SECURITY;
