-- The order limit's grace for stores that exist now (P5-03, owner's decision): each gets its
-- verification with the limit starting 30 days from today. Stores created later get theirs on
-- first use, limited from then. Before FORCE ROW LEVEL SECURITY, which would refuse the owner.
INSERT INTO "store_verifications" ("store_id", "order_limit_starts_at")
SELECT "id", now() + interval '30 days' FROM "stores"
ON CONFLICT ("store_id") DO NOTHING;
--> statement-breakpoint
-- FORCE ROW LEVEL SECURITY for the verification's tables (see 0001).
ALTER TABLE "store_verifications" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "verification_owners" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "verification_documents" FORCE ROW LEVEL SECURITY;
