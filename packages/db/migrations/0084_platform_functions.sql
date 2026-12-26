-- P5-04 (ADR-0029): the platform admin's reads and log. Its tables have row-level security
-- with no policy for the app role: only these functions, run as the owner, read and write
-- them. The merchants' tables they read get the owner's SELECT policies (see 0062).
CREATE POLICY "accounts_owner" ON "accounts" AS PERMISSIVE FOR SELECT
  USING (current_user = (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = 'public.accounts'::regclass));--> statement-breakpoint
CREATE POLICY "account_members_owner" ON "account_members" AS PERMISSIVE FOR SELECT
  USING (current_user = (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = 'public.account_members'::regclass));--> statement-breakpoint
CREATE POLICY "store_verifications_owner" ON "store_verifications" AS PERMISSIVE FOR SELECT
  USING (current_user = (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = 'public.store_verifications'::regclass));--> statement-breakpoint
-- The audit log is kept as written, even by its owner.
CREATE FUNCTION refuse_platform_audit_change() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'platform_audit_events is append-only';
END;
$$;--> statement-breakpoint
CREATE TRIGGER platform_audit_events_append_only BEFORE UPDATE OR DELETE ON "platform_audit_events"
  FOR EACH ROW EXECUTE FUNCTION refuse_platform_audit_change();--> statement-breakpoint
CREATE FUNCTION read_platform_staff(p_user_id uuid) RETURNS TABLE (role text, suspended boolean)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT s.role, s.suspended_at IS NOT NULL FROM public.platform_staff s WHERE s.user_id = p_user_id;
$$;--> statement-breakpoint
CREATE FUNCTION record_platform_audit(
  p_staff_user_id uuid, p_action text, p_target_type text, p_target_id text, p_target_label text,
  p_reason text, p_details jsonb
) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  INSERT INTO public.platform_audit_events
    (staff_user_id, action, target_type, target_id, target_label, reason, details)
  VALUES (p_staff_user_id, p_action, p_target_type, p_target_id, p_target_label, p_reason, coalesce(p_details, '{}'::jsonb));
$$;--> statement-breakpoint
CREATE FUNCTION list_platform_audit_events(p_search text, p_action text, p_limit int, p_offset int)
  RETURNS TABLE (
    id uuid, created_at timestamptz, staff_user_id uuid, staff_name text, action text,
    target_type text, target_id text, target_label text, reason text, total bigint
  )
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT e.id, e.created_at, e.staff_user_id, u.name, e.action, e.target_type, e.target_id,
    e.target_label, e.reason, count(*) OVER ()
  FROM public.platform_audit_events e
  LEFT JOIN public.users u ON u.id = e.staff_user_id
  WHERE (p_action IS NULL OR e.action = p_action)
    AND (p_search IS NULL OR e.target_label ILIKE '%' || p_search || '%'
         OR u.name ILIKE '%' || p_search || '%' OR e.reason ILIKE '%' || p_search || '%')
  ORDER BY e.created_at DESC, e.id DESC
  LIMIT p_limit OFFSET p_offset;
$$;--> statement-breakpoint
-- A merchant is an account: its owner, stores, plans, countries and verifications; found by
-- its name, its owner's email, or a store's subdomain or domain.
CREATE OR REPLACE FUNCTION list_platform_merchants(p_search text, p_tab text, p_limit int, p_offset int)
  RETURNS TABLE (
    account_id uuid, name text, owner_name text, owner_email text, store_count int,
    plans text[], countries text[], created_at timestamptz, in_trial boolean, closed boolean,
    verification_statuses text[], total bigint
  )
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  WITH merchants AS (
    SELECT a.id AS account_id, a.name, a.created_at, u.name AS owner_name, u.email AS owner_email,
      count(s.id)::int AS store_count,
      coalesce(array_agg(DISTINCT s.plan) FILTER (WHERE s.plan IS NOT NULL), '{}') AS plans,
      coalesce(array_agg(DISTINCT s.country) FILTER (WHERE s.id IS NOT NULL), '{}') AS countries,
      bool_or(s.trial_ends_at > now() AND s.archived_at IS NULL) AS in_trial,
      count(s.id) > 0 AND bool_and(s.archived_at IS NOT NULL) AS closed,
      coalesce(array_agg(DISTINCT coalesce(v.status, 'draft')) FILTER (WHERE s.id IS NOT NULL), '{}')
        AS verification_statuses,
      coalesce(string_agg(s.subdomain || ' ' || coalesce(s.primary_host, ''), ' '), '') AS hosts
    FROM public.accounts a
    LEFT JOIN public.account_members m ON m.account_id = a.id AND m.role = 'owner'
    LEFT JOIN public.users u ON u.id = m.user_id
    LEFT JOIN public.stores s ON s.account_id = a.id
    LEFT JOIN public.store_verifications v ON v.store_id = s.id
    GROUP BY a.id, a.name, a.created_at, u.name, u.email
  )
  SELECT account_id, name, owner_name, owner_email, store_count, plans, countries, created_at,
    coalesce(in_trial, false), coalesce(closed, false), verification_statuses, count(*) OVER ()
  FROM merchants
  WHERE (p_search IS NULL OR name ILIKE '%' || p_search || '%'
         OR owner_email ILIKE '%' || p_search || '%' OR hosts ILIKE '%' || p_search || '%')
    AND CASE p_tab
      WHEN 'trial' THEN coalesce(in_trial, false)
      WHEN 'verification' THEN verification_statuses && ARRAY['submitted', 'inReview']
      WHEN 'closed' THEN coalesce(closed, false)
      ELSE true END
  ORDER BY created_at DESC, account_id
  LIMIT p_limit OFFSET p_offset;
$$;--> statement-breakpoint
CREATE FUNCTION list_platform_merchant_stores(p_account_id uuid)
  RETURNS TABLE (
    store_id uuid, name text, subdomain text, primary_host text, country text, plan text,
    trial_ends_at timestamptz, archived_at timestamptz, created_at timestamptz,
    verification_status text, submitted_at timestamptz
  )
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT s.id, s.name, s.subdomain, s.primary_host, s.country, s.plan, s.trial_ends_at,
    s.archived_at, s.created_at, coalesce(v.status, 'draft'), v.submitted_at
  FROM public.stores s
  LEFT JOIN public.store_verifications v ON v.store_id = s.id
  WHERE s.account_id = p_account_id
  ORDER BY s.created_at;
$$;
