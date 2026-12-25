ALTER TABLE "store_verifications" ADD COLUMN "registered_address" text;--> statement-breakpoint
ALTER TABLE "store_verifications" ADD COLUMN "incorporated_on" date;--> statement-breakpoint
-- The sales bands follow screen 151 (P5-03b): answers in the earlier bands are asked again.
UPDATE "store_verifications" SET "monthly_sales" = NULL
WHERE "monthly_sales" IN ('under1k', 'from1kTo10k', 'from10kTo50k', 'over50k');
