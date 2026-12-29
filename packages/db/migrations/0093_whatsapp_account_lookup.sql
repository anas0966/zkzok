-- P5-10 (ADR-0033): Meta's webhook names a WhatsApp account, not a store, so
-- find_whatsapp_store (0092) reads the connections as their owner across stores (ids only),
-- as list_pending_domains does (0043).
CREATE POLICY "app_connections_owner" ON "app_connections" AS PERMISSIVE FOR SELECT
  USING (current_user = (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = 'public.app_connections'::regclass));
