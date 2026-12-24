-- P4-08a: customers under forced row-level security, and the customers of existing orders:
-- one per store and phone, named and reached as in their latest order, with the totals of
-- their orders not cancelled (less refunds), and their latest order's address as the default.
-- Forced row-level security is lifted for the owner only while they are written.
ALTER TABLE "customers" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "customer_addresses" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "customer_notes" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "orders" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "customers" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "customer_addresses" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
INSERT INTO "customers" (
  "store_id", "phone", "first_name", "last_name", "email", "marketing_consent", "locale",
  "orders_count", "total_spent", "last_order_at", "created_at", "updated_at"
)
SELECT DISTINCT ON (o."store_id", o."phone")
  o."store_id",
  o."phone",
  coalesce(o."shipping_address"->>'firstName', ''),
  coalesce(o."shipping_address"->>'lastName', ''),
  (SELECT e."email" FROM "orders" e
    WHERE e."store_id" = o."store_id" AND e."phone" = o."phone" AND e."email" IS NOT NULL
    ORDER BY e."created_at" DESC LIMIT 1),
  bool_or(o."marketing_consent") OVER w,
  o."locale",
  count(*) FILTER (WHERE o."status" <> 'cancelled') OVER w,
  coalesce(sum(o."total" - o."refunded") FILTER (WHERE o."status" <> 'cancelled') OVER w, 0),
  max(o."created_at") FILTER (WHERE o."status" <> 'cancelled') OVER w,
  min(o."created_at") OVER w,
  now()
FROM "orders" o
WINDOW w AS (PARTITION BY o."store_id", o."phone")
ORDER BY o."store_id", o."phone", o."created_at" DESC
ON CONFLICT ("store_id", "phone") DO NOTHING;--> statement-breakpoint
UPDATE "orders" AS o SET "customer_id" = c."id"
FROM "customers" c
WHERE c."store_id" = o."store_id" AND c."phone" = o."phone" AND o."customer_id" IS NULL;--> statement-breakpoint
INSERT INTO "customer_addresses" ("customer_id", "store_id", "address", "is_default")
SELECT DISTINCT ON (o."customer_id") o."customer_id", o."store_id", o."shipping_address", true
FROM "orders" o
WHERE o."customer_id" IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM "customer_addresses" a WHERE a."customer_id" = o."customer_id")
ORDER BY o."customer_id", o."created_at" DESC;--> statement-breakpoint
ALTER TABLE "orders" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "customers" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "customer_addresses" FORCE ROW LEVEL SECURITY;
