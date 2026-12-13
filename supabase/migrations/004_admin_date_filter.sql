-- 004: date range filter for the admin "Reopen pages" list.
-- Replaces admin_list_pages (adds optional p_from / p_to).
DROP FUNCTION IF EXISTS public.admin_list_pages(text, integer);

CREATE OR REPLACE FUNCTION public.admin_list_pages(
  p_page_table text,
  p_limit integer DEFAULT 60,
  p_from date DEFAULT NULL,
  p_to date DEFAULT NULL
)
RETURNS TABLE(id uuid, work_date date, page_no text, is_transferred boolean,
              entry_count bigint, ledger_count bigint)
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
BEGIN
  IF p_page_table = 'daily_pages' THEN
    RETURN QUERY
      SELECT p.id, p.work_date, p.page_no::text, p.is_transferred,
             (SELECT count(*) FROM public.daily_entries e WHERE e.page_id = p.id),
             (SELECT count(*) FROM public.ledger_entries l
               WHERE l.source_table = 'daily_pages' AND l.source_page_id = p.id)
      FROM public.daily_pages p
      WHERE (p_from IS NULL OR p.work_date >= p_from)
        AND (p_to   IS NULL OR p.work_date <= p_to)
      ORDER BY p.work_date DESC
      LIMIT p_limit;
  ELSIF p_page_table = 'daybook_pages' THEN
    RETURN QUERY
      SELECT p.id, p.work_date, p.page_no::text, p.is_transferred,
             (SELECT count(*) FROM public.daybook_entries e WHERE e.page_id = p.id),
             (SELECT count(*) FROM public.ledger_entries l
               WHERE l.source_table = 'daybook_pages' AND l.source_page_id = p.id)
      FROM public.daybook_pages p
      WHERE (p_from IS NULL OR p.work_date >= p_from)
        AND (p_to   IS NULL OR p.work_date <= p_to)
      ORDER BY p.work_date DESC
      LIMIT p_limit;
  ELSE
    RAISE EXCEPTION 'Invalid page table: %', p_page_table USING ERRCODE = 'P0001';
  END IF;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_list_pages(text, integer, date, date) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.admin_list_pages(text, integer, date, date) TO service_role;
