-- A reindex (P5-11, ADR-0034) notes the products the caller read under the store's own RLS:
-- the definer only writes them, and never reads a store's products itself.
DROP FUNCTION record_store_search_changes(uuid);--> statement-breakpoint
CREATE FUNCTION record_search_changes(store uuid, product_ids uuid[]) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  added integer;
BEGIN
  INSERT INTO public.search_changes (store_id, product_id)
    SELECT store, p FROM unnest(product_ids) AS p;
  GET DIAGNOSTICS added = ROW_COUNT;
  IF added > 0 THEN
    PERFORM pg_notify('search_changes', '');
  END IF;
  RETURN added;
END;
$$;
