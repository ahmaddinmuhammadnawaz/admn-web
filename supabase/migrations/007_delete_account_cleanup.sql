-- 007: deleting an account no longer leaves "ghost" transferred pages.
-- Before: if every entry on a transferred page belonged to the deleted account,
-- the page stayed transferred with 0 entries and 0 ledger rows. It could not be
-- deleted ("transferred") nor reopened ("no linked ledger entries").
-- Now: such emptied, transferred pages are removed together with the account.

CREATE OR REPLACE FUNCTION public.delete_account_cascade(p_account_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_daily   uuid[];
  v_daybook uuid[];
BEGIN
  PERFORM set_config('admn.allow_locked_entry_mutation', 'on', true);

  SELECT COALESCE(array_agg(DISTINCT page_id), '{}') INTO v_daily
    FROM public.daily_entries WHERE account_id = p_account_id;
  SELECT COALESCE(array_agg(DISTINCT page_id), '{}') INTO v_daybook
    FROM public.daybook_entries WHERE account_id = p_account_id;

  DELETE FROM public.daily_entries   WHERE account_id = p_account_id;
  DELETE FROM public.daybook_entries WHERE account_id = p_account_id;
  DELETE FROM public.ledger_entries  WHERE account_id = p_account_id;

  DELETE FROM public.daily_pages p
   WHERE p.id = ANY(v_daily) AND p.is_transferred
     AND NOT EXISTS (SELECT 1 FROM public.daily_entries e WHERE e.page_id = p.id);
  DELETE FROM public.daybook_pages p
   WHERE p.id = ANY(v_daybook) AND p.is_transferred
     AND NOT EXISTS (SELECT 1 FROM public.daybook_entries e WHERE e.page_id = p.id);

  DELETE FROM public.accounts WHERE id = p_account_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Account not found' USING ERRCODE = 'P0001';
  END IF;
END;
$$;
