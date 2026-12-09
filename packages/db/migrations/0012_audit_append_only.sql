-- The audit log is append-only (P1-07): FORCE RLS (see 0001), and the app role may only read
-- and add rows. Account deletion still removes them through the foreign key's cascade.
ALTER TABLE "audit_events" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'zkzok_app') THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON "audit_events" FROM zkzok_app;
  END IF;
END
$$;
