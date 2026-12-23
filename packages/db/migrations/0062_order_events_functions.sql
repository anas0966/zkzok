-- P4-06a: the order timeline under forced row-level security; and the worker lists the
-- orders whose time ran out across stores through one function (ids only): cash-on-delivery
-- orders never confirmed within the store's hours, transfers never paid within its days. The
-- owner reads these four tables only inside the function (its own SELECT policies).
ALTER TABLE "order_events" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "orders_owner" ON "orders" AS PERMISSIVE FOR SELECT
  USING (current_user = (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = 'public.orders'::regclass));--> statement-breakpoint
CREATE POLICY "store_checkout_settings_owner" ON "store_checkout_settings" AS PERMISSIVE FOR SELECT
  USING (current_user = (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = 'public.store_checkout_settings'::regclass));--> statement-breakpoint
CREATE POLICY "store_payment_settings_owner" ON "store_payment_settings" AS PERMISSIVE FOR SELECT
  USING (current_user = (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = 'public.store_payment_settings'::regclass));--> statement-breakpoint
CREATE POLICY "stores_owner" ON "stores" AS PERMISSIVE FOR SELECT
  USING (current_user = (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = 'public.stores'::regclass));--> statement-breakpoint
CREATE FUNCTION list_expired_orders() RETURNS TABLE (account_id uuid, store_id uuid, order_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT s.account_id, o.store_id, o.id FROM public.orders o
  JOIN public.stores s ON s.id = o.store_id
  LEFT JOIN public.store_checkout_settings c ON c.store_id = o.store_id
  LEFT JOIN public.store_payment_settings p ON p.store_id = o.store_id
  WHERE (o.status = 'unconfirmed'
         AND o.created_at < now() - make_interval(hours => coalesce(c.cod_confirmation_hours, 24)))
     OR (o.status = 'awaiting_payment'
         AND o.created_at < now() - make_interval(days => coalesce(p.bank_transfer_cancel_days, 3)))
  ORDER BY o.created_at LIMIT 200;
$$;
