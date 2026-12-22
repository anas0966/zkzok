-- P4-02b: the notifications' send log. The store's people read their store's rows (the
-- schema's select policy); only these functions write and count them, for the store of the
-- caller's own context: a signed-in store (`app.store_id`) or a public one (checkout,
-- `app.public_store_id`).
ALTER TABLE "notification_sends" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "notification_sends_owner" ON "notification_sends" AS PERMISSIVE FOR ALL
  USING (current_user = (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = 'public.notification_sends'::regclass))
  WITH CHECK (current_user = (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = 'public.notification_sends'::regclass));--> statement-breakpoint
REVOKE INSERT, UPDATE, DELETE ON "notification_sends" FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION is_current_notification_store(store uuid) RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT store IS NOT NULL AND store = coalesce(
    nullif(current_setting('app.store_id', true), '')::uuid,
    nullif(current_setting('app.public_store_id', true), '')::uuid);
$$;--> statement-breakpoint
CREATE FUNCTION record_notification_send(store uuid, send_purpose text, send_channel text,
    recipient_hash text, recipient_mask text, send_status text, provider_message_id text,
    error_code text) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT public.is_current_notification_store(store) THEN
    RAISE EXCEPTION 'notification log for another store' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.notification_sends
    (store_id, purpose, channel, recipient_hash, recipient_mask, status, provider_message_id, error_code)
  VALUES (store, send_purpose, send_channel, recipient_hash, left(recipient_mask, 80), send_status,
    left(provider_message_id, 200), left(error_code, 100));
END;
$$;--> statement-breakpoint
CREATE FUNCTION count_recent_notification_sends(store uuid, hashed_recipient text,
    send_purpose text, minutes integer) RETURNS integer
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT public.is_current_notification_store(store) THEN
    RAISE EXCEPTION 'notification log for another store' USING ERRCODE = '42501';
  END IF;
  RETURN (SELECT count(*)::integer FROM public.notification_sends s
    WHERE s.store_id = store AND s.recipient_hash = hashed_recipient AND s.purpose = send_purpose
      AND s.status = 'sent' AND s.created_at > now() - make_interval(mins => minutes));
END;
$$;
