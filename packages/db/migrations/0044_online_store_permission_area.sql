-- P3-10: the online store becomes its own permission area. Every saved role gets the grant it
-- had on settings, which guarded the online store until now, so nobody loses access.
-- FORCE ROW LEVEL SECURITY binds the owner too (0001), so it is lifted for this one update
-- across every account and restored in the same transaction.
ALTER TABLE "roles" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
UPDATE "roles"
SET "permissions" = "permissions" || jsonb_build_object('onlineStore', "permissions" -> 'settings')
WHERE NOT ("permissions" ? 'onlineStore') AND "permissions" ? 'settings';
--> statement-breakpoint
ALTER TABLE "roles" FORCE ROW LEVEL SECURITY;
