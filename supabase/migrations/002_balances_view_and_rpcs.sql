-- 002: Capture existing balance view + RPCs in version control.
-- Logic is unchanged from production. Only additions:
--   * view runs with the caller's RLS (security_invoker)
--   * functions pin search_path = public

-- 1. Outstanding summaries (used by /history)
CREATE OR REPLACE VIEW public.account_outstanding_summaries
WITH (security_invoker = true) AS
WITH all_entries AS (
  SELECT ledger_entries.account_id, ledger_entries.debit, ledger_entries.credit
  FROM ledger_entries
  UNION ALL
  SELECT de.account_id, de.debit, de.credit
  FROM daily_entries de
  JOIN daily_pages dp ON dp.id = de.page_id
  WHERE dp.is_transferred = false
  UNION ALL
  SELECT dbe.account_id, dbe.debit, dbe.credit
  FROM daybook_entries dbe
  JOIN daybook_pages dbp ON dbp.id = dbe.page_id
  WHERE dbp.is_transferred = false
)
SELECT
  a.id AS account_id,
  a.name,
  COALESCE(sum(e.debit), 0::numeric) AS total_debit,
  COALESCE(sum(e.credit), 0::numeric) AS total_credit,
  COALESCE(sum(e.debit - e.credit), 0::numeric) AS balance
FROM accounts a
LEFT JOIN all_entries e ON e.account_id = a.id
WHERE a.status = 'Active'::text
GROUP BY a.id, a.name
HAVING COALESCE(sum(e.debit), 0::numeric) > 0::numeric
    OR COALESCE(sum(e.credit), 0::numeric) > 0::numeric;

-- 2. Per-account balances with optional year filter (used by /ledger and /folder)
CREATE OR REPLACE FUNCTION public.get_account_balances(p_years integer[] DEFAULT NULL::integer[])
RETURNS TABLE(account_id uuid, balance numeric)
LANGUAGE sql
STABLE
SET search_path = public
AS $function$
  WITH all_entries AS (
    SELECT account_id, debit, credit, entry_date
    FROM ledger_entries
    UNION ALL
    SELECT de.account_id, de.debit, de.credit, dp.work_date AS entry_date
    FROM daily_entries de
    JOIN daily_pages dp ON dp.id = de.page_id
    WHERE dp.is_transferred = false
    UNION ALL
    SELECT dbe.account_id, dbe.debit, dbe.credit, dbp.work_date AS entry_date
    FROM daybook_entries dbe
    JOIN daybook_pages dbp ON dbp.id = dbe.page_id
    WHERE dbp.is_transferred = false
  )
  SELECT
    e.account_id,
    COALESCE(SUM(e.debit - e.credit), 0) AS balance
  FROM all_entries e
  WHERE p_years IS NULL OR EXTRACT(YEAR FROM e.entry_date)::int = ANY(p_years)
  GROUP BY e.account_id;
$function$;

-- 3. Account ledger with running balance (used by /account/[id])
CREATE OR REPLACE FUNCTION public.get_ledger_with_balances(
  p_account_id uuid,
  p_limit integer DEFAULT 101,
  p_offset integer DEFAULT 0,
  p_type text DEFAULT 'All'::text,
  p_from_date date DEFAULT NULL::date,
  p_to_date date DEFAULT NULL::date,
  p_search text DEFAULT NULL::text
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
  with_running AS (
    SELECT
      c.*,
      SUM(c.debit - c.credit) OVER (
        ORDER BY c.entry_date ASC, c.created_at ASC, c.id ASC
      ) AS running_balance
    FROM combined c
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
    )
  ORDER BY w.entry_date DESC, w.created_at DESC, w.id DESC
  LIMIT p_limit OFFSET p_offset;
$function$;
