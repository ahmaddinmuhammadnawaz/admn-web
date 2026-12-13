BEGIN;

-- Accounts can now only be permanently deleted through the checked function
ALTER FUNCTION public.permanently_delete_account(uuid) SECURITY DEFINER;
ALTER FUNCTION public.permanently_delete_account(uuid) SET search_path = public;
REVOKE DELETE ON public.accounts FROM authenticated;

COMMIT;