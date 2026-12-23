-- P4-07c: return numbers (R-1001 per store). Existing returns are numbered in creation order;
-- forced RLS is lifted for the owner only while they are numbered.
ALTER TABLE "store_order_counters" ADD COLUMN "last_return_number" integer DEFAULT 1000 NOT NULL;--> statement-breakpoint
ALTER TABLE "order_returns" ADD COLUMN "number" integer;--> statement-breakpoint
ALTER TABLE "order_returns" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "store_order_counters" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
UPDATE "order_returns" AS r SET "number" = numbered.n
FROM (
  SELECT "id", 1000 + row_number() OVER (PARTITION BY "store_id" ORDER BY "created_at", "id") AS n
  FROM "order_returns"
) AS numbered
WHERE r."id" = numbered."id";--> statement-breakpoint
UPDATE "store_order_counters" AS c SET "last_return_number" = latest.n
FROM (SELECT "store_id", max("number") AS n FROM "order_returns" GROUP BY "store_id") AS latest
WHERE c."store_id" = latest."store_id";--> statement-breakpoint
ALTER TABLE "order_returns" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "store_order_counters" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "order_returns" ALTER COLUMN "number" SET NOT NULL;--> statement-breakpoint
CREATE INDEX "order_returns_store_status_idx" ON "order_returns" USING btree ("store_id","status","created_at");--> statement-breakpoint
ALTER TABLE "order_returns" ADD CONSTRAINT "order_returns_store_number_unique" UNIQUE("store_id","number");
