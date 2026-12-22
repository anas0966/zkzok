-- P4-02c: the worker's list of sender domains to check, across stores (ids only); each check
-- then runs in its store's own context, as for domains (list_pending_domains, 0043).
ALTER TABLE "store_sender_domains" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- The owner reads it too (forced security binds the owner): the function below lists it.
CREATE POLICY "store_sender_domains_owner" ON "store_sender_domains" AS PERMISSIVE FOR SELECT
  USING (current_user = (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = 'public.store_sender_domains'::regclass));--> statement-breakpoint
CREATE FUNCTION list_pending_sender_domains() RETURNS TABLE (store_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT s.store_id FROM public.store_sender_domains s
  WHERE s.status = 'pending' AND s.check_until > now()
  ORDER BY s.checked_at NULLS FIRST LIMIT 200;
$$;
