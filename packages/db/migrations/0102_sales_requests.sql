CREATE TABLE "sales_requests" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"phone" text,
	"company" text,
	"topic" text,
	"monthly_sales" text,
	"stores" text,
	"market" text,
	"message" text,
	"reply_language" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"emailed_at" timestamp with time zone,
	"email_failures" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sales_requests" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "sales_requests_created_idx" ON "sales_requests" USING btree ("created_at");--> statement-breakpoint
-- P5-13: the platform site's sales forms. The table has row-level security with no policy
-- for the app role; these functions, run as the owner, are the only way in: one records a
-- request, the other marks its email sent or counts a failed send.
CREATE FUNCTION record_sales_request(
  p_kind text, p_name text, p_email text, p_phone text, p_company text, p_topic text,
  p_monthly_sales text, p_stores text, p_market text, p_message text, p_reply_language text
) RETURNS uuid
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  INSERT INTO public.sales_requests
    (kind, name, email, phone, company, topic, monthly_sales, stores, market, message, reply_language)
  VALUES
    (p_kind, p_name, p_email, p_phone, p_company, p_topic, p_monthly_sales, p_stores, p_market, p_message, p_reply_language)
  RETURNING id;
$$;--> statement-breakpoint
CREATE FUNCTION mark_sales_request_emailed(p_id uuid, p_sent boolean) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  UPDATE public.sales_requests
  SET emailed_at = CASE WHEN p_sent THEN now() ELSE emailed_at END,
      email_failures = email_failures + CASE WHEN p_sent THEN 0 ELSE 1 END
  WHERE id = p_id;
$$;
