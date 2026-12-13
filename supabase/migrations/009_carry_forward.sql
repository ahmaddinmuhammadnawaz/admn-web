-- 009: optional "carry forward earlier balance" for the financial-year filter.
-- p_carry = false (default) behaves exactly as before: only the selected years count.
-- p_carry = true: the opening balance = every entry dated BEFORE the earliest
-- selected year, and it is added to the selected years' entries.
-- Run this BEFORE deploying the code. Old signatures are dropped so PostgREST
-- never sees two overloads of the same function.

DROP FUNCTION IF EXISTS public.get_account_balances(integer[]);
DROP FUNCTION IF EXISTS public.get_outstanding_summaries(integer[]);
DROP FUNCTION IF EXISTS public.get_ledger_with_balances(uuid, integer, integer, text, date, date, text, integer[]);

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
     OR EXTRACT(YEAR FROM e.entry_date)::int = ANY(p_years)
     OR (p_carry AND EXTRACT(YEAR FROM e.entry_date)::int < (SELECT MIN(y) FROM unnest(p_years) AS y))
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
      (p_years IS NULL OR EXTRACT(YEAR FROM e.entry_date)::int = ANY(p_years)) AS in_sel,
      (p_carry AND p_years IS NOT NULL
        AND EXTRACT(YEAR FROM e.entry_date)::int < (SELECT MIN(y) FROM unnest(p_years) AS y)) AS is_open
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
      WHERE EXTRACT(YEAR FROM entry_date)::int < (SELECT MIN(y) FROM unnest(p_years) AS y)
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
      AND EXTRACT(YEAR FROM c.entry_date)::int < (SELECT MIN(y) FROM unnest(p_years) AS y)
  ),
  in_years AS (
    SELECT * FROM combined c
    WHERE p_years IS NULL
       OR EXTRACT(YEAR FROM c.entry_date)::int = ANY(p_years)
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
