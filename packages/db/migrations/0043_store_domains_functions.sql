-- P3-08a (ADR-0026): store domains under forced row-level security; the worker lists the
-- pending ones across stores through one function (ids only); and the storefront outbox
-- (ADR-0025) learns which changes touch a store's hosts, so the worker sends them too.
ALTER TABLE "store_domains" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "store_domains_owner" ON "store_domains" AS PERMISSIVE FOR SELECT
  USING (current_user = (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = 'public.store_domains'::regclass));--> statement-breakpoint
CREATE FUNCTION list_pending_domains() RETURNS TABLE (store_id uuid, domain_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT d.store_id, d.id FROM public.store_domains d
  WHERE d.status = 'pending' AND d.check_until > now()
  ORDER BY d.checked_at NULLS FIRST LIMIT 200;
$$;--> statement-breakpoint
-- TG_ARGV[1] = 'hosts' marks the change as one of the store's hosts.
CREATE OR REPLACE FUNCTION record_storefront_change() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  added integer;
  touches_hosts boolean := coalesce(TG_ARGV[1], '') = 'hosts';
BEGIN
  IF TG_OP = 'DELETE' THEN
    EXECUTE format('INSERT INTO public.storefront_changes (store_id, hosts) SELECT DISTINCT %I, $1 FROM old_rows', TG_ARGV[0]) USING touches_hosts;
  ELSE
    EXECUTE format('INSERT INTO public.storefront_changes (store_id, hosts) SELECT DISTINCT %I, $1 FROM new_rows', TG_ARGV[0]) USING touches_hosts;
  END IF;
  GET DIAGNOSTICS added = ROW_COUNT;
  IF added > 0 THEN
    PERFORM pg_notify('storefront_changes', '');
  END IF;
  RETURN NULL;
END;
$$;--> statement-breakpoint
DROP FUNCTION list_storefront_changes();--> statement-breakpoint
CREATE FUNCTION list_storefront_changes() RETURNS TABLE (store_id uuid, last_change bigint, hosts boolean)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT c.store_id, max(c.id), bool_or(c.hosts) FROM public.storefront_changes c
  GROUP BY c.store_id ORDER BY 2 LIMIT 500;
$$;--> statement-breakpoint
DROP TRIGGER stores_storefront_insert ON stores;--> statement-breakpoint
DROP TRIGGER stores_storefront_update ON stores;--> statement-breakpoint
DROP TRIGGER stores_storefront_delete ON stores;--> statement-breakpoint
DO $$
DECLARE
  watched text;
  store_column text;
BEGIN
  FOREACH watched IN ARRAY ARRAY['stores', 'store_domains'] LOOP
    store_column := CASE WHEN watched = 'stores' THEN 'id' ELSE 'store_id' END;
    EXECUTE format(
      'CREATE TRIGGER %I AFTER INSERT ON %I REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION record_storefront_change(%L, %L)',
      watched || '_storefront_insert', watched, store_column, 'hosts');
    EXECUTE format(
      'CREATE TRIGGER %I AFTER UPDATE ON %I REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION record_storefront_change(%L, %L)',
      watched || '_storefront_update', watched, store_column, 'hosts');
    EXECUTE format(
      'CREATE TRIGGER %I AFTER DELETE ON %I REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION record_storefront_change(%L, %L)',
      watched || '_storefront_delete', watched, store_column, 'hosts');
  END LOOP;
END;
$$;
