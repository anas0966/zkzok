-- Whether the person in `app.user_id` belongs to an account (P2-01). Read policies use it so
-- a person's accounts and stores come back in one query. SECURITY INVOKER: it reads
-- `account_members` under that table's own policies, so it sees only the person's own
-- memberships and grants nothing. An unset `app.user_id` matches no member.
CREATE OR REPLACE FUNCTION app_is_account_member(target_account_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM account_members
    WHERE account_members.account_id = target_account_id
      AND account_members.user_id = nullif(current_setting('app.user_id', true), '')::uuid
  )
$$;
