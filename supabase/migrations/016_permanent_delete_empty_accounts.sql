-- 016: a deleted account with ZERO entries can be permanently deleted.
-- An account that has any entry (ledger, Entry Book or Day Book) can never be
-- permanently deleted - it can only be restored.
-- Run this in the Supabase SQL Editor BEFORE deploying the code.

-- Which of these accounts have at least one entry of any kind?
CREATE OR REPLACE FUNCTION public.account_ids_with_entries(p_ids uuid[])
RETURNS SETOF uuid
LANGUAGE sql STABLE
SET search_path = public
AS $$
  SELECT DISTINCT t.account_id FROM (
    SELECT account_id FROM ledger_entries  WHERE account_id = ANY(p_ids)
    UNION ALL
    SELECT account_id FROM daily_entries   WHERE account_id = ANY(p_ids)
    UNION ALL
    SELECT account_id FROM daybook_entries WHERE account_id = ANY(p_ids)
  ) t;
$$;

-- Permanently delete one account. Returns the storage paths of its pictures
-- so the app can remove the files too.
CREATE OR REPLACE FUNCTION public.permanently_delete_account(p_account_id uuid)
RETURNS text[]
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_deleted timestamptz;
  v_paths text[];
BEGIN
  SELECT deleted_at INTO v_deleted
    FROM public.accounts
   WHERE id = p_account_id
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Account not found' USING ERRCODE = 'P0001';
  END IF;

  IF v_deleted IS NULL THEN
    RAISE EXCEPTION 'Only a deleted account can be permanently deleted.' USING ERRCODE = 'P0001';
  END IF;

  IF EXISTS (SELECT 1 FROM public.ledger_entries  WHERE account_id = p_account_id)
     OR EXISTS (SELECT 1 FROM public.daily_entries   WHERE account_id = p_account_id)
     OR EXISTS (SELECT 1 FROM public.daybook_entries WHERE account_id = p_account_id)
  THEN
    RAISE EXCEPTION 'This account has entries, so it cannot be permanently deleted. You can only restore it.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT COALESCE(array_agg(storage_path), '{}') INTO v_paths
    FROM public.account_documents WHERE account_id = p_account_id;

  DELETE FROM public.accounts WHERE id = p_account_id;  -- pictures rows cascade
  RETURN v_paths;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.account_ids_with_entries(uuid[]) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.account_ids_with_entries(uuid[]) TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.permanently_delete_account(uuid) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.permanently_delete_account(uuid) TO authenticated, service_role;
