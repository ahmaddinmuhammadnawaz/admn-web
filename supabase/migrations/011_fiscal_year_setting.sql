-- 011: configurable financial year (any start month, e.g. March -> February).
-- * public.app_settings stores the start month (key 'fy_start_month', default 1 = January).
-- * A financial year is NAMED BY THE CALENDAR YEAR IT STARTS IN:
--     start month = 3  ->  FY 2026 = 1 Mar 2026 .. 28 Feb 2027 (shown as 2026-27)
--     start month = 1  ->  FY 2026 = 1 Jan 2026 .. 31 Dec 2026 (same as before)
-- * The four balance functions below now group entries by financial year instead of calendar year.
-- Run this BEFORE deploying the code.

CREATE TABLE IF NOT EXISTS public.app_settings (
  key        text PRIMARY KEY,
  value      text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "authenticated full access" ON public.app_settings;
CREATE POLICY "authenticated full access" ON public.app_settings
  FOR ALL TO authenticated USING (true) WITH CHECK (true);

-- Start month of the financial year (1-12). Falls back to January.
CREATE OR REPLACE FUNCTION public.fy_start_month()
RETURNS integer
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT COALESCE(
    (SELECT CASE WHEN value ~ '^(1[0-2]|[1-9])$' THEN value::int END
       FROM public.app_settings WHERE key = 'fy_start_month'),
    1
  );
$$;

-- Financial year a date belongs to, named by the calendar year in which it starts.
CREATE OR REPLACE FUNCTION public.fiscal_year(d date, start_month integer)
RETURNS integer
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT EXTRACT(YEAR FROM d)::int
         - CASE WHEN EXTRACT(MONTH FROM d)::int < start_month THEN 1 ELSE 0 END;
$$;

-- 1. Per-account balances (ledger home + folders)
CREATE OR REPLACE FUNCTION public.get_account_balances(
  p_years integer[] DEFAULT NULL::integer[],
  p_carry boolean DEFAULT false
)
RETURNS TABLE(account_id uuid, balance numeric)
LANGUAGE sql
STABLE
SET search_path = public
AS $function$
  WITH all_entries AS (
    SELECT account_id, debit, credit, entry_date FROM ledger_entries
    UNION ALL
    SELECT de.account_id, de.debit, de.credit, dp.work_date
    FROM daily_entries de JOIN daily_pages dp ON dp.id = de.page_id
    WHERE dp.is_transferred = false
    UNION ALL
    SELECT dbe.account_id, dbe.debit, dbe.credit, dbp.work_date
    FROM daybook_entries dbe JOIN daybook_pages dbp ON dbp.id = dbe.page_id
    WHERE dbp.is_transferred = false
  )
  SELECT e.account_id, COALESCE(SUM(e.debit - e.credit), 0) AS balance
  FROM all_entries e
  WHERE p_years IS NULL
     OR public.fiscal_year(e.entry_date, (SELECT public.fy_start_month())) = ANY(p_years)
     OR (p_carry AND public.fiscal_year(e.entry_date, (SELECT public.fy_start_month())) < (SELECT MIN(y) FROM unnest(p_years) AS y))
  GROUP BY e.account_id;
$function$;

-- 2. Outstanding summaries (/history). New column "opening".
CREATE OR REPLACE FUNCTION public.get_outstanding_summaries(
  p_years integer[] DEFAULT NULL::integer[],
  p_carry boolean DEFAULT false
)
RETURNS TABLE(account_id uuid, name text, total_debit numeric, total_credit numeric, opening numeric, balance numeric)
LANGUAGE sql
STABLE
SET search_path = public
AS $function$
  WITH all_entries AS (
    SELECT account_id, debit, credit, entry_date FROM ledger_entries
    UNION ALL
    SELECT de.account_id, de.debit, de.credit, dp.work_date
    FROM daily_entries de JOIN daily_pages dp ON dp.id = de.page_id
    WHERE dp.is_transferred = false
    UNION ALL
    SELECT dbe.account_id, dbe.debit, dbe.credit, dbp.work_date
    FROM daybook_entries dbe JOIN daybook_pages dbp ON dbp.id = dbe.page_id
    WHERE dbp.is_transferred = false
  ),
  tagged AS (
    SELECT
      e.account_id, e.debit, e.credit,
      (p_years IS NULL OR public.fiscal_year(e.entry_date, (SELECT public.fy_start_month())) = ANY(p_years)) AS in_sel,
      (p_carry AND p_years IS NOT NULL
        AND public.fiscal_year(e.entry_date, (SELECT public.fy_start_month())) < (SELECT MIN(y) FROM unnest(p_years) AS y)) AS is_open
    FROM all_entries e
  )
  SELECT
    a.id,
    a.name,
    COALESCE(sum(t.debit)  FILTER (WHERE t.in_sel), 0::numeric),
    COALESCE(sum(t.credit) FILTER (WHERE t.in_sel), 0::numeric),
    COALESCE(sum(t.debit - t.credit) FILTER (WHERE t.is_open), 0::numeric),
    COALESCE(sum(t.debit - t.credit) FILTER (WHERE t.in_sel OR t.is_open), 0::numeric)
  FROM accounts a
  LEFT JOIN tagged t ON t.account_id = a.id
  WHERE a.status = 'Active'
  GROUP BY a.id, a.name
  HAVING COALESCE(sum(t.debit)  FILTER (WHERE t.in_sel), 0) > 0
      OR COALESCE(sum(t.credit) FILTER (WHERE t.in_sel), 0) > 0
      OR COALESCE(sum(t.debit - t.credit) FILTER (WHERE t.is_open), 0) <> 0;
$function$;

-- 3. Opening balance of one account (shown on the account page)
CREATE OR REPLACE FUNCTION public.get_account_opening_balance(
  p_account_id uuid,
  p_years integer[] DEFAULT NULL::integer[],
  p_carry boolean DEFAULT false
)
RETURNS numeric
LANGUAGE sql
STABLE
SET search_path = public
AS $function$
  WITH all_entries AS (
    SELECT debit, credit, entry_date FROM ledger_entries WHERE account_id = p_account_id
    UNION ALL
    SELECT de.debit, de.credit, dp.work_date
    FROM daily_entries de JOIN daily_pages dp ON dp.id = de.page_id
    WHERE de.account_id = p_account_id AND dp.is_transferred = false
    UNION ALL
    SELECT dbe.debit, dbe.credit, dbp.work_date
    FROM daybook_entries dbe JOIN daybook_pages dbp ON dbp.id = dbe.page_id
    WHERE dbe.account_id = p_account_id AND dbp.is_transferred = false
  )
  SELECT CASE
    WHEN p_carry AND p_years IS NOT NULL THEN COALESCE((
      SELECT SUM(debit - credit) FROM all_entries
      WHERE public.fiscal_year(entry_date, (SELECT public.fy_start_month())) < (SELECT MIN(y) FROM unnest(p_years) AS y)
    ), 0)
    ELSE 0
  END;
$function$;

-- 4. Account ledger: running balance starts from the opening balance when p_carry
CREATE OR REPLACE FUNCTION public.get_ledger_with_balances(
  p_account_id uuid,
  p_limit integer DEFAULT 101,
  p_offset integer DEFAULT 0,
  p_type text DEFAULT 'All'::text,
  p_from_date date DEFAULT NULL::date,
  p_to_date date DEFAULT NULL::date,
  p_search text DEFAULT NULL::text,
  p_years integer[] DEFAULT NULL::integer[],
  p_carry boolean DEFAULT false
)
RETURNS TABLE(
  id uuid, account_id uuid, debit numeric, credit numeric, page_no text,
  detail text, reference text, entry_date date, created_at timestamp with time zone,
  running_balance numeric, source text, source_page_id uuid
)
LANGUAGE sql
STABLE
SET search_path = public
AS $function$
  WITH combined AS (
    SELECT
      id, account_id, debit, credit, page_no, detail, reference, entry_date, created_at,
      'ledger'::text AS source,
      NULL::uuid AS source_page_id
    FROM ledger_entries
    WHERE account_id = p_account_id

    UNION ALL

    SELECT
      de.id, de.account_id, de.debit, de.credit,
      dp.page_no::text AS page_no,
      de.detail, de.reference,
      dp.work_date AS entry_date,
      de.created_at,
      'daily'::text AS source,
      dp.id AS source_page_id
    FROM daily_entries de
    JOIN daily_pages dp ON dp.id = de.page_id
    WHERE de.account_id = p_account_id
      AND dp.is_transferred = false

    UNION ALL

    SELECT
      dbe.id, dbe.account_id, dbe.debit, dbe.credit,
      ('DB-' || dbp.page_no)::text AS page_no,
      dbe.detail, dbe.reference,
      dbp.work_date AS entry_date,
      dbe.created_at,
      'daybook'::text AS source,
      dbp.id AS source_page_id
    FROM daybook_entries dbe
    JOIN daybook_pages dbp ON dbp.id = dbe.page_id
    WHERE dbe.account_id = p_account_id
      AND dbp.is_transferred = false
  ),
  opening AS (
    SELECT COALESCE(SUM(c.debit - c.credit), 0) AS amt
    FROM combined c
    WHERE p_carry AND p_years IS NOT NULL
      AND public.fiscal_year(c.entry_date, (SELECT public.fy_start_month())) < (SELECT MIN(y) FROM unnest(p_years) AS y)
  ),
  in_years AS (
    SELECT * FROM combined c
    WHERE p_years IS NULL
       OR public.fiscal_year(c.entry_date, (SELECT public.fy_start_month())) = ANY(p_years)
  ),
  with_running AS (
    SELECT
      c.*,
      (SELECT amt FROM opening) + SUM(c.debit - c.credit) OVER (
        ORDER BY c.entry_date ASC, c.created_at ASC, c.id ASC
      ) AS running_balance
    FROM in_years c
  )
  SELECT
    w.id, w.account_id, w.debit, w.credit, w.page_no, w.detail, w.reference,
    w.entry_date, w.created_at, w.running_balance, w.source, w.source_page_id
  FROM with_running w
  WHERE (p_from_date IS NULL OR w.entry_date >= p_from_date)
    AND (p_to_date IS NULL OR w.entry_date <= p_to_date)
    AND (
      p_type = 'All'
      OR (p_type = 'Debit' AND w.debit > 0)
      OR (p_type = 'Credit' AND w.credit > 0)
    )
    AND (
      p_search IS NULL
      OR COALESCE(w.detail, '') ILIKE '%' || p_search || '%'
      OR COALESCE(w.reference, '') ILIKE '%' || p_search || '%'
      OR COALESCE(w.page_no, '') ILIKE '%' || p_search || '%'
      OR (EXTRACT(DAY FROM w.entry_date)::int::text || '/'
          || EXTRACT(MONTH FROM w.entry_date)::int::text || '/'
          || to_char(w.entry_date, 'YY')) ILIKE '%' || p_search || '%'
    )
  ORDER BY w.entry_date DESC, w.created_at DESC, w.id DESC
  LIMIT p_limit OFFSET p_offset;
$function$;
