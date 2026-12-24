-- P4-10: the started checkouts, reminder opt-outs and stores' cart recovery under forced
-- row-level security; the worker lists the checkouts due a reminder across stores through one
-- function (ids only): a contact, no order, no reminder yet, the store's delay passed since the
-- contact's last change, the store's recovery on, and neither email nor phone opted out. The
-- owner reads these three tables only inside the function (its own SELECT policies).
ALTER TABLE "cart_checkouts" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "cart_reminder_opt_outs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "store_cart_recovery" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "cart_checkouts_owner" ON "cart_checkouts" AS PERMISSIVE FOR SELECT
  USING (current_user = (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = 'public.cart_checkouts'::regclass));--> statement-breakpoint
CREATE POLICY "cart_reminder_opt_outs_owner" ON "cart_reminder_opt_outs" AS PERMISSIVE FOR SELECT
  USING (current_user = (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = 'public.cart_reminder_opt_outs'::regclass));--> statement-breakpoint
CREATE POLICY "store_cart_recovery_owner" ON "store_cart_recovery" AS PERMISSIVE FOR SELECT
  USING (current_user = (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = 'public.store_cart_recovery'::regclass));--> statement-breakpoint
CREATE FUNCTION list_due_cart_reminders() RETURNS TABLE (store_id uuid, checkout_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT c.store_id, c.id FROM public.cart_checkouts c
  LEFT JOIN public.store_cart_recovery r ON r.store_id = c.store_id
  WHERE c.order_id IS NULL
    AND c.reminder_sent_at IS NULL
    AND c.cart_id IS NOT NULL
    AND coalesce(r.enabled, true)
    AND c.contact_updated_at < now() - make_interval(hours => coalesce(r.delay_hours, 1))
    AND c.contact_updated_at > now() - interval '7 days'
    AND NOT EXISTS (
      SELECT 1 FROM public.cart_reminder_opt_outs o
      WHERE o.store_id = c.store_id
        AND o.contact_hash IN (
          encode(sha256(convert_to('email:' || coalesce(c.email, ''), 'UTF8')), 'hex'),
          encode(sha256(convert_to('phone:' || coalesce(c.phone, ''), 'UTF8')), 'hex')
        )
    )
  ORDER BY c.contact_updated_at LIMIT 200;
$$;
