-- FORCE ROW LEVEL SECURITY for the inventory tables (P2-07; see 0001). The history is
-- append-only like the audit log (see 0012): the app role may only read and add rows.
ALTER TABLE "locations" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "location_stores" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "inventory_levels" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "inventory_movements" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "inventory_transfers" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "inventory_transfer_lines" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "store_inventory_settings" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'zkzok_app') THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON "inventory_movements" FROM zkzok_app;
  END IF;
END
$$;
