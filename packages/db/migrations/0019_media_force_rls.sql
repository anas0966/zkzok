-- FORCE ROW LEVEL SECURITY for the media tables (P2-03; see 0001).
ALTER TABLE "media_assets" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "product_media" FORCE ROW LEVEL SECURITY;
