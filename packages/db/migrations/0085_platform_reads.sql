-- P5-04 (ADR-0029): one merchant and one store as the platform admin reads them (127, 127b),
-- through the owner's SELECT policies of 0084.
CREATE FUNCTION read_platform_merchant(p_account_id uuid)
  RETURNS TABLE (account_id uuid, name text, owner_name text, owner_email text, created_at timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT a.id, a.name, u.name, u.email, a.created_at
  FROM public.accounts a
  LEFT JOIN public.account_members m ON m.account_id = a.id AND m.role = 'owner'
  LEFT JOIN public.users u ON u.id = m.user_id
  WHERE a.id = p_account_id
  LIMIT 1;
$$;--> statement-breakpoint
CREATE FUNCTION read_platform_store(p_store_id uuid)
  RETURNS TABLE (store_id uuid, account_id uuid, account_name text, name text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT s.id, s.account_id, a.name, s.name
  FROM public.stores s JOIN public.accounts a ON a.id = s.account_id
  WHERE s.id = p_store_id;
$$;
