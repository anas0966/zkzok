-- P5-11: every product that existed before the search index is noted for it, so the worker's
-- first passes index the whole catalog. Forced row-level security is lifted for the owner
-- only while they are read.
ALTER TABLE "products" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
INSERT INTO "search_changes" ("store_id", "product_id") SELECT "store_id", "id" FROM "products";--> statement-breakpoint
ALTER TABLE "products" FORCE ROW LEVEL SECURITY;
