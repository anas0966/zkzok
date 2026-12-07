-- FORCE ROW LEVEL SECURITY (ADR-0014): without it the table owner (zkzok_owner, which runs
-- migrations) bypasses the policies. Drizzle cannot generate this, so every tenant table is
-- listed here; `findUnprotectedTables` fails CI when one is missing.
ALTER TABLE "accounts" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "stores" FORCE ROW LEVEL SECURITY;
