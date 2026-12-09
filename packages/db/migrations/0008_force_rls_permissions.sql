-- FORCE ROW LEVEL SECURITY for the permissions tables (P1-05; see 0001).
ALTER TABLE "roles" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "store_role_assignments" FORCE ROW LEVEL SECURITY;
