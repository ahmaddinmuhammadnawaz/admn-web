-- 008: server-side account search now also matches the page number and the date
-- (d/m/yy, e.g. 5/3/26), exactly like the old browser-side search did.
-- Same signature as 006, so CREATE OR REPLACE is safe (no overload created).

CREATE OR REPLACE FUNCTION public.get_ledger_with_balances(
  p_account_id uuid,
  p_limit integer DEFAULT 101,
  p_offset integer DEFAULT 0,
  p_type text DEFAULT 'All'::text,
  p_from_date date DEFAULT NULL::date,
  p_to_date date DEFAULT NULL::date,
  p_search text DEFAULT NULL::text,
  p_years integer[] DEFAULT NULL::integer[]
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
  in_years AS (
    SELECT * FROM combined c
    WHERE p_years IS NULL
       OR EXTRACT(YEAR FROM c.entry_date)::int = ANY(p_years)
  ),
  with_running AS (
    SELECT
      c.*,
      SUM(c.debit - c.credit) OVER (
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
