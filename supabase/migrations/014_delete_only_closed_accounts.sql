-- 014: an account with entries can only be deleted after it is settled AND closed.
-- An account with no entries at all can be deleted directly.
-- Run this BEFORE deploying the code.

CREATE OR REPLACE FUNCTION public.soft_delete_account(p_account_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_status text;
  v_balance numeric;
BEGIN
  SELECT status INTO v_status
    FROM public.accounts
   WHERE id = p_account_id AND deleted_at IS NULL
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Account not found or already deleted' USING ERRCODE = 'P0001';
  END IF;

  IF EXISTS (SELECT 1 FROM public.ledger_entries WHERE account_id = p_account_id)
     OR EXISTS (SELECT 1 FROM public.daily_entries WHERE account_id = p_account_id)
     OR EXISTS (SELECT 1 FROM public.daybook_entries WHERE account_id = p_account_id)
  THEN
    SELECT running_balance INTO v_balance
      FROM public.get_ledger_with_balances(
        p_account_id => p_account_id, p_limit => 1, p_offset => 0, p_type => 'All');

    IF ROUND(COALESCE(v_balance, 0), 2) <> 0 THEN
      RAISE EXCEPTION 'Settle the balance to 0, then close the account before deleting it.' USING ERRCODE = 'P0001';
    END IF;

    IF v_status IS DISTINCT FROM 'Closed' THEN
      RAISE EXCEPTION 'Close the account before deleting it.' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  UPDATE public.accounts SET deleted_at = now() WHERE id = p_account_id;
END;
$$;
