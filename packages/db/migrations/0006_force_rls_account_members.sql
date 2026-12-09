-- FORCE ROW LEVEL SECURITY for the tenant tables added in P1-04 (see 0001). `findUnprotectedTables`
-- fails CI when a table with `account_id` or `store_id` lacks it.
ALTER TABLE "account_members" FORCE ROW LEVEL SECURITY;
