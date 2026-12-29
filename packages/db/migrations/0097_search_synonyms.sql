CREATE TABLE "store_search_synonyms" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"words" text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "store_search_synonyms" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "store_search_synonyms" ADD CONSTRAINT "store_search_synonyms_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "store_search_synonyms_store_idx" ON "store_search_synonyms" USING btree ("store_id","updated_at");--> statement-breakpoint
CREATE POLICY "tenant_store_isolation" ON "store_search_synonyms" AS PERMISSIVE FOR ALL TO public USING ("store_search_synonyms"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid) WITH CHECK ("store_search_synonyms"."store_id" = nullif(current_setting('app.store_id', true), '')::uuid);--> statement-breakpoint
-- Only the store reads or writes its synonyms, the owner included (ADR-0014).
ALTER TABLE "store_search_synonyms" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- After an index pass (P5-11), the stores it touched get a new storefront version, so their
-- cached search pages are built again from the index as it now is (ADR-0025, ADR-0034).
CREATE FUNCTION record_search_indexed(stores uuid[]) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  added integer;
BEGIN
  INSERT INTO public.storefront_changes (store_id) SELECT DISTINCT s FROM unnest(stores) AS s;
  GET DIAGNOSTICS added = ROW_COUNT;
  IF added > 0 THEN
    PERFORM pg_notify('storefront_changes', '');
  END IF;
  RETURN added;
END;
$$;
