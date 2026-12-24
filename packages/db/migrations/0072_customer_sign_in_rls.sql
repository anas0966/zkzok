-- P4-08c: shoppers' sign-in codes and sessions under forced row-level security (the owner too).
ALTER TABLE "customer_sign_in_codes" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "customer_sessions" FORCE ROW LEVEL SECURITY;
