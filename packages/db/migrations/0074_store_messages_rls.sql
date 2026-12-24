-- P4-09: the store's message settings, members' alert choices and message deliveries under
-- forced row-level security (the owner too).
ALTER TABLE "store_message_settings" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "member_alert_preferences" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "message_deliveries" FORCE ROW LEVEL SECURITY;
