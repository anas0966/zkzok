-- FORCE ROW LEVEL SECURITY for the catalog tables (P2-02; see 0001), and SKUs unique in a
-- store. The SKU constraint is deferred to commit so one save may swap two variants' SKUs;
-- NULLs stay distinct (a variant may have no SKU). Not expressible in the Drizzle schema.
ALTER TABLE "products" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "product_options" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "product_variants" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "product_translations" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "variant_market_prices" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "product_variants" ADD CONSTRAINT "product_variants_store_sku_unique" UNIQUE ("store_id", "sku") DEFERRABLE INITIALLY DEFERRED;
