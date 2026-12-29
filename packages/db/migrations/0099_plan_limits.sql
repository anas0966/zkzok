ALTER TABLE "store_subscriptions" ADD COLUMN "credit_cents" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
-- A store's plan limits (P5-12, ADR-0035), for the modules that add staff or locations: they
-- count their own rows and ask here, so none of them reads billing's tables. A store with no
-- subscription yet (still in setup) has no limit.
CREATE FUNCTION read_store_plan_limits(store uuid) RETURNS TABLE (staff_seats integer, locations integer)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT p.staff_seats, p.locations
  FROM public.store_subscriptions x JOIN public.billing_plans p ON p.id = x.plan_id
  WHERE x.store_id = store;
$$;
