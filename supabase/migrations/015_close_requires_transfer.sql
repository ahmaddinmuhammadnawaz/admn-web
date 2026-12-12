-- 015: an account can only be closed after ALL its entries are transferred
-- to the ledger and the ledger balance is 0. Closed accounts cannot receive
-- new Entry Book / Day Book entries. Deleting also requires no pending entries.
-- Run this in the Supabase SQL Editor BEFORE deploying the code.

-- Helper: how many untransferred (pending) entries an account has
CREATE OR REPLACE FUNCTION public.account_pending_entry_count(p_account_id uuid)
RETURNS integer
LANGUAGE sql STABLE
SET search_path = public
AS $$
  SELECT (
    (SELECT count(*) FROM daily_entries de
       JOIN daily_pages dp ON dp.id = de.page_id
      WHERE de.account_id = p_account_id AND dp.is_transferred = false)
  + (SELECT count(*) FROM daybook_entries dbe
       JOIN daybook_pages dbp ON dbp.id = dbe.page_id
      WHERE dbe.account_id = p_account_id AND dbp.is_transferred = false)
  )::integer;
$$;

-- 1. Guard the Active -> Closed change
CREATE OR REPLACE FUNCTION public.guard_account_close()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_balance numeric;
BEGIN
  -- backup restore sets this flag
  IF current_setting('admn.allow_locked_entry_mutation', true) = 'on' THEN
    RETURN NEW;
  END IF;

  IF NEW.status = 'Closed' AND OLD.status IS DISTINCT FROM 'Closed' THEN
    IF public.account_pending_entry_count(NEW.id) > 0 THEN
      RAISE EXCEPTION 'Transfer all Entry Book / Day Book entries of this account to the ledger before closing it.'
        USING ERRCODE = 'P0001';
    END IF;

    SELECT COALESCE(SUM(debit - credit), 0) INTO v_balance
      FROM public.ledger_entries WHERE account_id = NEW.id;

    IF ROUND(v_balance, 2) <> 0 THEN
      RAISE EXCEPTION 'Settle the balance to 0 before closing the account.'
        USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_accounts_guard_close ON public.accounts;
CREATE TRIGGER trg_accounts_guard_close
  BEFORE UPDATE OF status ON public.accounts
  FOR EACH ROW EXECUTE FUNCTION public.guard_account_close();

-- 2. Closed accounts cannot receive pending entries
--    (extends the deleted-account guard from 013)
CREATE OR REPLACE FUNCTION public.block_entry_for_deleted_account()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_status text;
  v_deleted timestamptz;
BEGIN
  IF current_setting('admn.allow_locked_entry_mutation', true) = 'on' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.account_id IS NOT DISTINCT FROM OLD.account_id THEN
    RETURN NEW;
  END IF;

  SELECT status, deleted_at INTO v_status, v_deleted
    FROM public.accounts WHERE id = NEW.account_id;

  IF v_deleted IS NOT NULL THEN
    RAISE EXCEPTION 'This account is deleted. Restore it before adding entries.' USING ERRCODE = 'P0001';
  END IF;
  IF v_status = 'Closed' THEN
    RAISE EXCEPTION 'This account is closed. Re-open it before adding entries.' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

-- 3. Delete: same rules as 014, plus no pending entries may remain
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

  IF public.account_pending_entry_count(p_account_id) > 0 THEN
    RAISE EXCEPTION 'Transfer all pending entries of this account before deleting it.' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.accounts SET deleted_at = now() WHERE id = p_account_id;
END;
$$;
