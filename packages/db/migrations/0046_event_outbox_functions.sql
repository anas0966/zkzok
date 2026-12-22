-- P4-02a (ADR-0028): the event outbox. Services write events only through
-- record_outbox_event, in their own transaction and for their own store; the worker registers
-- its consumers, claims due deliveries (SKIP LOCKED, so two workers never take the same one)
-- and finishes them. Only the tables' owner, i.e. these SECURITY DEFINER functions, sees rows.
ALTER TABLE "outbox_consumers" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "outbox_events" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "outbox_deliveries" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DO $$
DECLARE
  owned text;
BEGIN
  FOREACH owned IN ARRAY ARRAY['outbox_consumers', 'outbox_events', 'outbox_deliveries'] LOOP
    EXECUTE format(
      'CREATE POLICY %I ON %I AS PERMISSIVE FOR ALL
         USING (current_user = (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = %L::regclass))
         WITH CHECK (current_user = (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = %L::regclass))',
      owned || '_owner', owned, 'public.' || owned, 'public.' || owned);
    EXECUTE format('REVOKE ALL ON %I FROM PUBLIC', owned);
  END LOOP;
END;
$$;--> statement-breakpoint
CREATE FUNCTION record_outbox_event(store uuid, event_kind text, event_payload jsonb) RETURNS bigint
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  event_id bigint;
  added integer;
BEGIN
  -- Only for the store of the caller's own transaction (`runInTenantContext`).
  IF store IS NULL OR store IS DISTINCT FROM nullif(current_setting('app.store_id', true), '')::uuid THEN
    RAISE EXCEPTION 'outbox event for another store' USING ERRCODE = '42501';
  END IF;
  -- The same rules as `isOutboxEventKind` and `OUTBOX_PAYLOAD_MAX_BYTES` (events/rules.ts).
  IF event_kind IS NULL OR length(event_kind) > 64 OR event_kind !~ '^[a-z][a-zA-Z]*(\.[a-z][a-zA-Z]*)+$' THEN
    RAISE EXCEPTION 'invalid outbox event kind' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(event_payload) IS DISTINCT FROM 'object' OR octet_length(event_payload::text) > 8192 THEN
    RAISE EXCEPTION 'invalid outbox event payload' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.outbox_events (store_id, kind, payload)
    VALUES (store, event_kind, event_payload) RETURNING id INTO event_id;
  INSERT INTO public.outbox_deliveries (event_id, consumer)
    SELECT event_id, c.name FROM public.outbox_consumers c
    WHERE c.active AND event_kind = ANY (c.kinds);
  GET DIAGNOSTICS added = ROW_COUNT;
  IF added > 0 THEN
    PERFORM pg_notify('outbox_events', '');
  END IF;
  RETURN event_id;
END;
$$;--> statement-breakpoint
CREATE FUNCTION register_outbox_consumer(consumer_name text, consumer_kinds text[]) RETURNS void
  LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  INSERT INTO public.outbox_consumers (name, kinds, active, registered_at)
    VALUES (consumer_name, consumer_kinds, true, now())
  ON CONFLICT (name) DO UPDATE SET kinds = excluded.kinds, active = true, registered_at = now();
$$;--> statement-breakpoint
CREATE FUNCTION retire_outbox_consumers(kept text[]) RETURNS integer
  LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  WITH retired AS (
    UPDATE public.outbox_consumers SET active = false
    WHERE active AND NOT (name = ANY (kept)) RETURNING 1
  )
  SELECT count(*)::integer FROM retired;
$$;--> statement-breakpoint
CREATE FUNCTION claim_outbox_deliveries(consumer_name text, max_count integer, lease interval)
  RETURNS TABLE (delivery_id bigint, event_id bigint, store_id uuid, kind text, payload jsonb,
                 attempts integer, created_at timestamptz)
  LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  WITH due AS (
    SELECT d.id FROM public.outbox_deliveries d
    WHERE d.consumer = consumer_name AND d.status IN ('pending', 'running') AND d.next_at <= now()
    ORDER BY d.next_at, d.id
    LIMIT least(greatest(max_count, 1), 500)
    FOR UPDATE SKIP LOCKED
  ), claimed AS (
    -- `running` until the lease ends: a worker that dies leaves it due again then.
    UPDATE public.outbox_deliveries d
    SET status = 'running', attempts = d.attempts + 1, next_at = now() + lease
    FROM due WHERE d.id = due.id
    RETURNING d.id, d.event_id, d.attempts
  )
  SELECT c.id, e.id, e.store_id, e.kind, e.payload, c.attempts, e.created_at
  FROM claimed c JOIN public.outbox_events e ON e.id = c.event_id
  ORDER BY c.id;
$$;--> statement-breakpoint
CREATE FUNCTION finish_outbox_delivery(delivery bigint, failure text, retry_at timestamptz) RETURNS void
  LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  UPDATE public.outbox_deliveries SET
    status = CASE WHEN failure IS NULL THEN 'delivered' WHEN retry_at IS NULL THEN 'failed' ELSE 'pending' END,
    next_at = coalesce(retry_at, next_at),
    last_error = left(failure, 500),
    delivered_at = CASE WHEN failure IS NULL THEN now() ELSE NULL END
  WHERE id = delivery AND status = 'running';
$$;--> statement-breakpoint
CREATE FUNCTION list_outbox_deliveries(consumer_name text)
  RETURNS TABLE (delivery_id bigint, event_id bigint, status text, attempts integer,
                 next_at timestamptz, last_error text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT d.id, d.event_id, d.status, d.attempts, d.next_at, d.last_error
  FROM public.outbox_deliveries d WHERE d.consumer = consumer_name ORDER BY d.id DESC LIMIT 500;
$$;--> statement-breakpoint
CREATE FUNCTION prune_outbox_events(older_than interval) RETURNS integer
  LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  -- Events whose deliveries are all settled; their deliveries go with them (cascade).
  WITH pruned AS (
    DELETE FROM public.outbox_events e
    WHERE e.created_at < now() - older_than
      AND NOT EXISTS (
        SELECT 1 FROM public.outbox_deliveries d
        WHERE d.event_id = e.id AND d.status IN ('pending', 'running'))
    RETURNING 1
  )
  SELECT count(*)::integer FROM pruned;
$$;
