-- FORCE ROW LEVEL SECURITY for redirects, their visits, preferences and the password
-- (P3-06d; see 0001).
ALTER TABLE "store_redirects" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "store_redirect_hits" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "store_preferences" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "store_access" FORCE ROW LEVEL SECURITY;
