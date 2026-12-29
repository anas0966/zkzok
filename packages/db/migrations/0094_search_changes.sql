CREATE TABLE "search_changes" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "search_changes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "search_changes_product_idx" ON "search_changes" USING btree ("store_id","product_id","id");--> statement-breakpoint
-- Only the owner reads or clears the outbox (ADR-0034), as with storefront_changes (0041).
ALTER TABLE "search_changes" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "search_changes_owner" ON "search_changes" AS PERMISSIVE FOR ALL
  USING (current_user = (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = 'public.search_changes'::regclass))
  WITH CHECK (current_user = (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = 'public.search_changes'::regclass));--> statement-breakpoint
REVOKE ALL ON "search_changes" FROM PUBLIC;--> statement-breakpoint
-- Notes the products a statement changed: TG_ARGV[0] names the column holding the product
-- (`id` on products, `product_id` on its variants and translations).
CREATE FUNCTION record_search_change() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  added integer;
BEGIN
  IF TG_OP = 'DELETE' THEN
    EXECUTE format('INSERT INTO public.search_changes (store_id, product_id) SELECT DISTINCT store_id, %I FROM old_rows', TG_ARGV[0]);
  ELSE
    EXECUTE format('INSERT INTO public.search_changes (store_id, product_id) SELECT DISTINCT store_id, %I FROM new_rows', TG_ARGV[0]);
  END IF;
  GET DIAGNOSTICS added = ROW_COUNT;
  IF added > 0 THEN
    PERFORM pg_notify('search_changes', '');
  END IF;
  RETURN NULL;
END;
$$;--> statement-breakpoint
-- The products to index next (at most 500 per pass), each with its last outbox row.
CREATE FUNCTION list_search_changes() RETURNS TABLE (store_id uuid, product_id uuid, last_change bigint)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT c.store_id, c.product_id, max(c.id) FROM public.search_changes c
  GROUP BY c.store_id, c.product_id ORDER BY 3 LIMIT 500;
$$;--> statement-breakpoint
-- Clears what was indexed: each product's rows up to the one seen; later rows stay.
CREATE FUNCTION clear_search_changes(stores uuid[], product_ids uuid[], up_to bigint[]) RETURNS integer
  LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  WITH done AS (
    SELECT * FROM unnest(stores, product_ids, up_to) AS d(store_id, product_id, last_change)
  ), cleared AS (
    DELETE FROM public.search_changes c USING done
    WHERE c.store_id = done.store_id AND c.product_id = done.product_id AND c.id <= done.last_change
    RETURNING 1
  )
  SELECT count(*)::integer FROM cleared;
$$;--> statement-breakpoint
-- Notes every product of a store (a reindex; synonyms changing, P5-11 part 2).
CREATE FUNCTION record_store_search_changes(store uuid) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  added integer;
BEGIN
  INSERT INTO public.search_changes (store_id, product_id)
    SELECT p.store_id, p.id FROM public.products p WHERE p.store_id = store;
  GET DIAGNOSTICS added = ROW_COUNT;
  IF added > 0 THEN
    PERFORM pg_notify('search_changes', '');
  END IF;
  RETURN added;
END;
$$;--> statement-breakpoint
DO $$
DECLARE
  watched text;
  product_column text;
BEGIN
  FOREACH watched IN ARRAY ARRAY['products', 'product_variants', 'product_translations'] LOOP
    product_column := CASE WHEN watched = 'products' THEN 'id' ELSE 'product_id' END;
    EXECUTE format(
      'CREATE TRIGGER %I AFTER INSERT ON %I REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION record_search_change(%L)',
      watched || '_search_insert', watched, product_column);
    EXECUTE format(
      'CREATE TRIGGER %I AFTER UPDATE ON %I REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION record_search_change(%L)',
      watched || '_search_update', watched, product_column);
    EXECUTE format(
      'CREATE TRIGGER %I AFTER DELETE ON %I REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION record_search_change(%L)',
      watched || '_search_delete', watched, product_column);
  END LOOP;
END;
$$;
