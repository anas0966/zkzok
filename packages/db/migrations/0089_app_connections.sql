-- ADR-0032: the payment apps' connections become every connectable app's (payments, shipping).
-- The rows stay as they are; the policy and FORCE ROW LEVEL SECURITY follow the table.
ALTER TABLE "payment_app_connections" RENAME TO "app_connections";--> statement-breakpoint
ALTER TABLE "app_connections" RENAME CONSTRAINT "payment_app_connections_app_unique" TO "app_connections_app_unique";--> statement-breakpoint
ALTER TABLE "app_connections" RENAME CONSTRAINT "payment_app_connections_mode_check" TO "app_connections_mode_check";--> statement-breakpoint
ALTER TABLE "app_connections" RENAME CONSTRAINT "payment_app_connections_status_check" TO "app_connections_status_check";--> statement-breakpoint
ALTER INDEX "payment_app_connections_pkey" RENAME TO "app_connections_pkey";--> statement-breakpoint
ALTER TABLE "app_connections" ADD COLUMN "last_event_type" text;--> statement-breakpoint
ALTER TABLE "app_connections" ADD COLUMN "last_event_at" timestamp with time zone;--> statement-breakpoint
-- The last event each connected payment app sent, as the admin read it before.
UPDATE "app_connections" AS connection
SET "last_event_type" = latest."type", "last_event_at" = latest."received_at"
FROM (
  SELECT DISTINCT ON ("store_id", "app_id") "store_id", "app_id", "type", "received_at"
  FROM "payment_events"
  ORDER BY "store_id", "app_id", "received_at" DESC
) AS latest
WHERE connection."store_id" = latest."store_id" AND connection."app_id" = latest."app_id";
