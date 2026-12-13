-- 018: Run this in the Supabase SQL editor BEFORE deploying the new app code.
BEGIN;

-- 1. Only the transfer function (and admin/service role) may write ledger rows.
ALTER FUNCTION public.transfer_page_to_ledger(text, uuid) SECURITY DEFINER;
ALTER FUNCTION public.transfer_page_to_ledger(text, uuid) SET search_path = public;
REVOKE EXECUTE ON FUNCTION public.transfer_page_to_ledger(text, uuid) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.transfer_page_to_ledger(text, uuid) TO authenticated, service_role;
REVOKE INSERT, UPDATE, DELETE ON public.ledger_entries FROM authenticated;
DROP POLICY IF EXISTS "ledger_entries_insert_authenticated" ON public.ledger_entries;
DROP POLICY IF EXISTS "ledger_entries_delete_authenticated" ON public.ledger_entries;

-- 2. Tidy default execute permission.
REVOKE EXECUTE ON FUNCTION public.account_pending_entry_count(uuid) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.account_pending_entry_count(uuid) TO authenticated, service_role;

-- 3. Delete a folder and detach its accounts in one transaction.
CREATE OR REPLACE FUNCTION public.delete_folder(p_folder_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  UPDATE public.accounts SET folder_id = NULL WHERE folder_id = p_folder_id;
  DELETE FROM public.folders WHERE id = p_folder_id;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.delete_folder(uuid) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.delete_folder(uuid) TO authenticated, service_role;

COMMIT;
