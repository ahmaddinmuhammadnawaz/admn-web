-- 012: Tighten RLS, Storage policies, and RPC/table privileges.
-- * Locks public.app_settings writes to service_role (reads remain available to authenticated).
-- * Tightens public.account_documents and storage.objects (account-documents bucket) with
--   path, account existence, size, and max-count checks, and prevents deleting storage
--   objects still referenced by public.account_documents.
-- * Locks public.restore_backup(jsonb, text) to service_role only.
-- * Ensures RLS is enabled and anon/PUBLIC privileges are revoked across all core tables,
--   views, and RPCs while preserving /api/health (anon SELECT on folders -> 0 rows via RLS)
--   and all authenticated accounting workflows.

-- ---------- 1. public.app_settings ----------------------------------------
ALTER TABLE public.app_settings
  DROP CONSTRAINT IF EXISTS app_settings_fy_start_month_chk;
ALTER TABLE public.app_settings
  ADD CONSTRAINT app_settings_fy_start_month_chk
  CHECK (key <> 'fy_start_month' OR value ~ '^(1[0-2]|[1-9])$');

ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "authenticated full access" ON public.app_settings;
DROP POLICY IF EXISTS "app_settings_select_authenticated" ON public.app_settings;
CREATE POLICY "app_settings_select_authenticated" ON public.app_settings
  FOR SELECT TO authenticated USING (true);

REVOKE ALL ON public.app_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.app_settings TO authenticated;
GRANT ALL ON public.app_settings TO service_role;

-- ---------- 2. public.account_documents -----------------------------------
ALTER TABLE public.account_documents ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "account_documents_all" ON public.account_documents;
DROP POLICY IF EXISTS "account_documents_select_authenticated" ON public.account_documents;
DROP POLICY IF EXISTS "account_documents_insert_authenticated" ON public.account_documents;
DROP POLICY IF EXISTS "account_documents_delete_authenticated" ON public.account_documents;

CREATE POLICY "account_documents_select_authenticated" ON public.account_documents
  FOR SELECT TO authenticated
  USING (true);

CREATE POLICY "account_documents_insert_authenticated" ON public.account_documents
  FOR INSERT TO authenticated
  WITH CHECK (
    storage_path ~* ('^' || account_id::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$')
    AND (size_bytes IS NULL OR (size_bytes > 0 AND size_bytes <= 5242880))
    AND EXISTS (SELECT 1 FROM public.accounts a WHERE a.id = account_documents.account_id)
    AND (SELECT count(*) FROM public.account_documents d WHERE d.account_id = account_documents.account_id) < 20
  );

CREATE POLICY "account_documents_delete_authenticated" ON public.account_documents
  FOR DELETE TO authenticated
  USING (true);

REVOKE ALL ON public.account_documents FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.account_documents TO authenticated;
GRANT ALL ON public.account_documents TO service_role;

-- ---------- 3. storage.objects (account-documents bucket) -----------------
DROP POLICY IF EXISTS "account_documents_read" ON storage.objects;
DROP POLICY IF EXISTS "account_documents_insert" ON storage.objects;
DROP POLICY IF EXISTS "account_documents_delete" ON storage.objects;

CREATE POLICY "account_documents_read" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'account-documents'
    AND EXISTS (
      SELECT 1 FROM public.account_documents d
      WHERE d.storage_path = name
    )
  );

CREATE POLICY "account_documents_insert" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'account-documents'
    AND name ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$'
    AND EXISTS (
      SELECT 1 FROM public.accounts a
      WHERE a.id = (split_part(name, '/', 1))::uuid
    )
    AND (
      SELECT count(*) FROM public.account_documents d
      WHERE d.account_id = (split_part(name, '/', 1))::uuid
    ) < 20
  );

-- Only allow deleting unlinked objects (row is deleted first, or upload rolled back).
CREATE POLICY "account_documents_delete" ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'account-documents'
    AND name ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$'
    AND NOT EXISTS (
      SELECT 1 FROM public.account_documents d
      WHERE d.storage_path = name
    )
  );

-- ---------- 4. Core tables RLS & privileges -------------------------------
DO $$
DECLARE
  t text;
  pol record;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'folders',
    'accounts',
    'ledger_entries',
    'daily_pages',
    'daily_entries',
    'daybook_pages',
    'daybook_entries'
  ]
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    FOR pol IN
      SELECT policyname
      FROM pg_policies
      WHERE schemaname = 'public' AND tablename = t
    LOOP
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', pol.policyname, t);
    END LOOP;
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
  END LOOP;
END;
$$;

-- /api/health pings folders with anon key; RLS with no anon policy returns 0 rows cleanly.
GRANT SELECT ON public.folders TO anon;

-- folders
GRANT SELECT, INSERT, UPDATE, DELETE ON public.folders TO authenticated;
CREATE POLICY "folders_authenticated_all" ON public.folders
  FOR ALL TO authenticated USING (true) WITH CHECK (true);

-- accounts
GRANT SELECT, INSERT, UPDATE, DELETE ON public.accounts TO authenticated;
CREATE POLICY "accounts_authenticated_all" ON public.accounts
  FOR ALL TO authenticated USING (true) WITH CHECK (true);

-- ledger_entries (updates are admin/service_role only; authenticated inserts/deletes via transfer/delete RPCs)
GRANT SELECT, INSERT, DELETE ON public.ledger_entries TO authenticated;
CREATE POLICY "ledger_entries_select_authenticated" ON public.ledger_entries
  FOR SELECT TO authenticated USING (true);
CREATE POLICY "ledger_entries_insert_authenticated" ON public.ledger_entries
  FOR INSERT TO authenticated WITH CHECK (true);
CREATE POLICY "ledger_entries_delete_authenticated" ON public.ledger_entries
  FOR DELETE TO authenticated USING (true);

-- daily_pages (reopening a transferred page is service_role only)
GRANT SELECT, INSERT, UPDATE, DELETE ON public.daily_pages TO authenticated;
CREATE POLICY "daily_pages_select_authenticated" ON public.daily_pages
  FOR SELECT TO authenticated USING (true);
CREATE POLICY "daily_pages_insert_authenticated" ON public.daily_pages
  FOR INSERT TO authenticated WITH CHECK (is_transferred = false);
CREATE POLICY "daily_pages_update_authenticated" ON public.daily_pages
  FOR UPDATE TO authenticated
  USING (is_transferred = false)
  WITH CHECK (is_transferred = true);
CREATE POLICY "daily_pages_delete_authenticated" ON public.daily_pages
  FOR DELETE TO authenticated
  USING (is_transferred = false OR current_setting('admn.allow_locked_entry_mutation', true) = 'on');

-- daybook_pages (reopening a transferred page is service_role only)
GRANT SELECT, INSERT, UPDATE, DELETE ON public.daybook_pages TO authenticated;
CREATE POLICY "daybook_pages_select_authenticated" ON public.daybook_pages
  FOR SELECT TO authenticated USING (true);
CREATE POLICY "daybook_pages_insert_authenticated" ON public.daybook_pages
  FOR INSERT TO authenticated WITH CHECK (is_transferred = false);
CREATE POLICY "daybook_pages_update_authenticated" ON public.daybook_pages
  FOR UPDATE TO authenticated
  USING (is_transferred = false)
  WITH CHECK (is_transferred = true);
CREATE POLICY "daybook_pages_delete_authenticated" ON public.daybook_pages
  FOR DELETE TO authenticated
  USING (is_transferred = false OR current_setting('admn.allow_locked_entry_mutation', true) = 'on');

-- daily_entries & daybook_entries (transferred-page lock enforced by triggers)
GRANT SELECT, INSERT, UPDATE, DELETE ON public.daily_entries TO authenticated;
CREATE POLICY "daily_entries_authenticated_all" ON public.daily_entries
  FOR ALL TO authenticated USING (true) WITH CHECK (true);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.daybook_entries TO authenticated;
CREATE POLICY "daybook_entries_authenticated_all" ON public.daybook_entries
  FOR ALL TO authenticated USING (true) WITH CHECK (true);

-- ---------- 5. Views & RPCs -----------------------------------------------
REVOKE ALL ON public.account_outstanding_summaries FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.account_outstanding_summaries TO authenticated, service_role;

-- Admin-only RPCs (restore_backup was missing REVOKE/GRANT)
REVOKE EXECUTE ON FUNCTION public.restore_backup(jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.restore_backup(jsonb, text) TO service_role;

-- Authenticated + service_role RPCs (strip default PUBLIC/anon execute)
REVOKE EXECUTE ON FUNCTION public.transfer_page_to_ledger(text, uuid) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.transfer_page_to_ledger(text, uuid) TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.delete_account_cascade(uuid) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.delete_account_cascade(uuid) TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.delete_work_page(text, uuid) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.delete_work_page(text, uuid) TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.fy_start_month() FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.fy_start_month() TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.fiscal_year(date, integer) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.fiscal_year(date, integer) TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.get_account_balances(integer[], boolean) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.get_account_balances(integer[], boolean) TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.get_outstanding_summaries(integer[], boolean) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.get_outstanding_summaries(integer[], boolean) TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.get_account_opening_balance(uuid, integer[], boolean) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.get_account_opening_balance(uuid, integer[], boolean) TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.get_ledger_with_balances(uuid, integer, integer, text, date, date, text, integer[], boolean) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.get_ledger_with_balances(uuid, integer, integer, text, date, date, text, integer[], boolean) TO authenticated, service_role;
