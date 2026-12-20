-- P3-07 (ADR-0025): the storefront's outbox. Statement-level triggers on every table a
-- store's pages read add one row per changed store, and notify the worker; the worker reads
-- and clears the outbox only through the two functions below. Nothing else can reach it.
ALTER TABLE "storefront_changes" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- Only the table's owner, i.e. the SECURITY DEFINER functions below, sees or writes rows.
CREATE POLICY "storefront_changes_owner" ON "storefront_changes" AS PERMISSIVE FOR ALL
  USING (current_user = (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = 'public.storefront_changes'::regclass))
  WITH CHECK (current_user = (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = 'public.storefront_changes'::regclass));--> statement-breakpoint
REVOKE ALL ON "storefront_changes" FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION record_storefront_change() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  added integer;
BEGIN
  -- TG_ARGV[0] names the column holding the store (`store_id`, or `id` on `stores`).
  IF TG_OP = 'DELETE' THEN
    EXECUTE format('INSERT INTO public.storefront_changes (store_id) SELECT DISTINCT %I FROM old_rows', TG_ARGV[0]);
  ELSE
    EXECUTE format('INSERT INTO public.storefront_changes (store_id) SELECT DISTINCT %I FROM new_rows', TG_ARGV[0]);
  END IF;
  GET DIAGNOSTICS added = ROW_COUNT;
  IF added > 0 THEN
    PERFORM pg_notify('storefront_changes', '');
  END IF;
  RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE FUNCTION list_storefront_changes() RETURNS TABLE (store_id uuid, last_change bigint)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT c.store_id, max(c.id) FROM public.storefront_changes c GROUP BY c.store_id ORDER BY 2 LIMIT 500;
$$;--> statement-breakpoint
CREATE FUNCTION clear_storefront_changes(store uuid, up_to bigint) RETURNS integer
  LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  WITH cleared AS (
    DELETE FROM public.storefront_changes c WHERE c.store_id = store AND c.id <= up_to RETURNING 1
  )
  SELECT count(*)::integer FROM cleared;
$$;--> statement-breakpoint
DO $$
DECLARE
  watched text;
  store_column text;
BEGIN
  FOREACH watched IN ARRAY ARRAY[
    'products', 'product_options', 'product_variants', 'product_translations', 'product_media',
    'variant_market_prices', 'collections', 'collection_products', 'inventory_levels',
    'location_stores', 'store_inventory_settings', 'media_assets', 'theme_versions',
    'theme_version_media', 'store_pages', 'store_menus', 'store_redirects',
    'store_preferences', 'stores'
  ] LOOP
    store_column := CASE WHEN watched = 'stores' THEN 'id' ELSE 'store_id' END;
    EXECUTE format(
      'CREATE TRIGGER %I AFTER INSERT ON %I REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION record_storefront_change(%L)',
      watched || '_storefront_insert', watched, store_column);
    EXECUTE format(
      'CREATE TRIGGER %I AFTER UPDATE ON %I REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION record_storefront_change(%L)',
      watched || '_storefront_update', watched, store_column);
    EXECUTE format(
      'CREATE TRIGGER %I AFTER DELETE ON %I REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION record_storefront_change(%L)',
      watched || '_storefront_delete', watched, store_column);
  END LOOP;
END;
$$;
