-- FORCE ROW LEVEL SECURITY for the collection tables (P2-06; see 0001).
ALTER TABLE "collections" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "collection_products" FORCE ROW LEVEL SECURITY;
