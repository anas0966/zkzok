ALTER TABLE "order_refunds" DROP CONSTRAINT "order_refunds_status_check";--> statement-breakpoint
ALTER TABLE "order_refunds" DROP CONSTRAINT "order_refunds_method_check";--> statement-breakpoint
ALTER TABLE "orders" DROP CONSTRAINT "orders_payment_method_check";--> statement-breakpoint
ALTER TABLE "order_refunds" ADD CONSTRAINT "order_refunds_status_check" CHECK ("order_refunds"."status" in ('pending_approval', 'processing', 'completed', 'declined', 'failed'));--> statement-breakpoint
ALTER TABLE "order_refunds" ADD CONSTRAINT "order_refunds_method_check" CHECK ("order_refunds"."method" in ('bank_transfer', 'cash', 'original_payment'));--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_payment_method_check" CHECK ("orders"."payment_method" in ('cod', 'bank_transfer', 'card'));--> statement-breakpoint
-- P5-05: a card order waits 30 minutes for its payment (owner's decision), then is cancelled
-- and its stock released like the others.
CREATE OR REPLACE FUNCTION list_expired_orders() RETURNS TABLE (account_id uuid, store_id uuid, order_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT s.account_id, o.store_id, o.id FROM public.orders o
  JOIN public.stores s ON s.id = o.store_id
  LEFT JOIN public.store_checkout_settings c ON c.store_id = o.store_id
  LEFT JOIN public.store_payment_settings p ON p.store_id = o.store_id
  WHERE (o.status = 'unconfirmed'
         AND o.created_at < now() - make_interval(hours => coalesce(c.cod_confirmation_hours, 24)))
     OR (o.status = 'awaiting_payment' AND o.payment_method = 'bank_transfer'
         AND o.created_at < now() - make_interval(days => coalesce(p.bank_transfer_cancel_days, 3)))
     OR (o.status = 'awaiting_payment' AND o.payment_method = 'card'
         AND o.created_at < now() - make_interval(mins => 30))
  ORDER BY o.created_at LIMIT 200;
$$;
