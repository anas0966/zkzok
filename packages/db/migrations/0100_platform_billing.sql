-- The platform's billing screens (P5-12, 130 and 131): its staff read every plan with its
-- unpublished draft, edit the draft and publish it, and follow the stores whose payment failed.
-- Every function checks nothing itself: the services check the staff member's role first.
-- The platform's functions read invoices and charges across accounts, as the owner (P5-12).
CREATE POLICY "billing_invoices_owner" ON "billing_invoices" AS PERMISSIVE FOR SELECT
  USING (current_user = (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = 'public.billing_invoices'::regclass));--> statement-breakpoint
CREATE POLICY "billing_charges_owner" ON "billing_charges" AS PERMISSIVE FOR SELECT
  USING (current_user = (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = 'public.billing_charges'::regclass));--> statement-breakpoint
CREATE FUNCTION list_platform_billing_plans()
  RETURNS TABLE (
    id text, monthly_cents int, yearly_cents int, trial_days int, staff_seats int,
    locations int, draft jsonb, published_at timestamptz, subscribers bigint
  )
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT p.id, p.monthly_cents, p.yearly_cents, p.trial_days, p.staff_seats, p.locations,
    p.draft, p.published_at,
    (SELECT count(*) FROM public.store_subscriptions x
      WHERE x.plan_id = p.id AND x.status IN ('trial', 'active', 'pastDue'))
  FROM public.billing_plans p
  ORDER BY p.monthly_cents;
$$;--> statement-breakpoint
-- A plan's draft, kept apart from what stores pay until it is published.
CREATE FUNCTION save_billing_plan_draft(p_plan text, p_draft jsonb) RETURNS boolean
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  UPDATE public.billing_plans SET draft = p_draft WHERE id = p_plan RETURNING true;
$$;--> statement-breakpoint
-- Publishing applies the draft to new subscriptions and renewals past their price lock; a
-- subscriber keeps the price it holds for 12 months from subscribing.
CREATE FUNCTION publish_billing_plan(p_plan text) RETURNS boolean
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  UPDATE public.billing_plans SET
    monthly_cents = coalesce((draft ->> 'monthlyCents')::int, monthly_cents),
    yearly_cents = coalesce((draft ->> 'yearlyCents')::int, yearly_cents),
    trial_days = coalesce((draft ->> 'trialDays')::int, trial_days),
    staff_seats = CASE WHEN draft ? 'staffSeats' THEN (draft ->> 'staffSeats')::int ELSE staff_seats END,
    locations = CASE WHEN draft ? 'locations' THEN (draft ->> 'locations')::int ELSE locations END,
    draft = NULL,
    published_at = now()
  WHERE id = p_plan AND draft IS NOT NULL
  RETURNING true;
$$;--> statement-breakpoint
-- The stores whose payment failed (131): past due or closed for it, with the open invoice,
-- the last refusal and how many attempts were made, oldest failure first.
CREATE FUNCTION list_platform_dunning(p_limit int, p_offset int)
  RETURNS TABLE (
    store_id uuid, store_name text, account_id uuid, owner_email text, status text,
    plan_id text, invoice_number text, total_cents int, failed_at timestamptz,
    attempts bigint, decline_code text, total bigint
  )
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT s.id, s.name, s.account_id, u.email, x.status, x.plan_id, i.number, i.total_cents,
    i.failed_at,
    (SELECT count(*) FROM public.billing_charges c WHERE c.invoice_id = i.id),
    (SELECT c.decline_code FROM public.billing_charges c WHERE c.invoice_id = i.id
      ORDER BY c.attempt DESC LIMIT 1),
    count(*) OVER ()
  FROM public.store_subscriptions x
  JOIN public.stores s ON s.id = x.store_id
  JOIN public.billing_invoices i ON i.store_id = x.store_id AND i.status = 'open'
  LEFT JOIN public.account_members m ON m.account_id = s.account_id AND m.role = 'owner'
  LEFT JOIN public.users u ON u.id = m.user_id
  WHERE x.status IN ('pastDue', 'locked')
  ORDER BY i.failed_at NULLS LAST, i.id
  LIMIT p_limit OFFSET p_offset;
$$;--> statement-breakpoint
-- The subscriptions by status, and what the paying ones bring in a month (a yearly price
-- counts as a twelfth), in USD cents.
CREATE FUNCTION read_platform_billing_summary()
  RETURNS TABLE (status text, subscriptions bigint, monthly_cents bigint)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT x.status, count(*),
    coalesce(sum(CASE WHEN x.period = 'yearly' THEN x.price_cents / 12 ELSE x.price_cents END), 0)::bigint
  FROM public.store_subscriptions x
  GROUP BY x.status;
$$;
