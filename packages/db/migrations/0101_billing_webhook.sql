CREATE INDEX "billing_charges_ref_idx" ON "billing_charges" USING btree ("gateway","gateway_ref");--> statement-breakpoint
-- The billing webhook (P5-12, 1b) finds a charge's account and store by the gateway's
-- reference, before it updates the charge in that account's context.
CREATE FUNCTION find_billing_charge(p_gateway text, p_ref text)
  RETURNS TABLE (account_id uuid, store_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT c.account_id, i.store_id
  FROM public.billing_charges c
  JOIN public.billing_invoices i ON i.id = c.invoice_id
  WHERE c.gateway = p_gateway AND c.gateway_ref = p_ref
  LIMIT 1;
$$;
