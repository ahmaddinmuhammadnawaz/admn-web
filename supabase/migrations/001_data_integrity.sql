-- Phase 1: Data Integrity RPCs and Transferred-Page Lock Triggers
-- All functions use SECURITY INVOKER so caller RLS/permissions apply.

-- 1. Trigger function to block INSERT/UPDATE/DELETE on entries belonging to a transferred page.
CREATE OR REPLACE FUNCTION public.prevent_transferred_page_entry_mutation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_page_table text := TG_ARGV[0];
  v_page_id uuid;
  v_is_transferred boolean;
BEGIN
  -- Transaction-local bypass only used inside wipe_all_data, restore_backup, and delete_account_cascade.
  IF current_setting('admn.allow_locked_entry_mutation', true) = 'on' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF v_page_table NOT IN ('daily_pages', 'daybook_pages') THEN
    RAISE EXCEPTION 'Invalid page table in trigger: %', v_page_table;
  END IF;

  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    v_page_id := OLD.page_id;
    IF v_page_table = 'daily_pages' THEN
      SELECT is_transferred INTO v_is_transferred FROM public.daily_pages WHERE id = v_page_id FOR SHARE;
    ELSE
      SELECT is_transferred INTO v_is_transferred FROM public.daybook_pages WHERE id = v_page_id FOR SHARE;
    END IF;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Page not found' USING ERRCODE = 'P0001';
    END IF;
    IF v_is_transferred THEN
      RAISE EXCEPTION 'This page is already transferred and locked' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  IF TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND NEW.page_id IS DISTINCT FROM OLD.page_id) THEN
    v_page_id := NEW.page_id;
    IF v_page_table = 'daily_pages' THEN
      SELECT is_transferred INTO v_is_transferred FROM public.daily_pages WHERE id = v_page_id FOR SHARE;
    ELSE
      SELECT is_transferred INTO v_is_transferred FROM public.daybook_pages WHERE id = v_page_id FOR SHARE;
    END IF;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Page not found' USING ERRCODE = 'P0001';
    END IF;
    IF v_is_transferred THEN
      RAISE EXCEPTION 'This page is already transferred and locked' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_daily_entries_block_transferred ON public.daily_entries;
CREATE TRIGGER trg_daily_entries_block_transferred
  BEFORE INSERT OR UPDATE OR DELETE ON public.daily_entries
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_transferred_page_entry_mutation('daily_pages');

DROP TRIGGER IF EXISTS trg_daybook_entries_block_transferred ON public.daybook_entries;
CREATE TRIGGER trg_daybook_entries_block_transferred
  BEFORE INSERT OR UPDATE OR DELETE ON public.daybook_entries
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_transferred_page_entry_mutation('daybook_pages');

-- 2. Atomic transfer of a daily or daybook page to ledger_entries
CREATE OR REPLACE FUNCTION public.transfer_page_to_ledger(p_page_table text, p_page_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_work_date date;
  v_page_no text;
  v_is_transferred boolean;
  v_formatted_page_no text;
  v_inserted_count integer := 0;
BEGIN
  IF p_page_table = 'daily_pages' THEN
    SELECT work_date, page_no::text, is_transferred
      INTO v_work_date, v_page_no, v_is_transferred
      FROM public.daily_pages
      WHERE id = p_page_id
      FOR UPDATE;
  ELSIF p_page_table = 'daybook_pages' THEN
    SELECT work_date, page_no::text, is_transferred
      INTO v_work_date, v_page_no, v_is_transferred
      FROM public.daybook_pages
      WHERE id = p_page_id
      FOR UPDATE;
  ELSE
    RAISE EXCEPTION 'Invalid page table: %', p_page_table USING ERRCODE = 'P0001';
  END IF;

  IF NOT FOUND OR v_is_transferred THEN
    RAISE EXCEPTION 'Invalid or already transferred page' USING ERRCODE = 'P0001';
  END IF;

  IF v_page_no IS NULL OR btrim(v_page_no) = '' THEN
    RAISE EXCEPTION 'Page number is missing' USING ERRCODE = 'P0001';
  END IF;

  v_formatted_page_no := CASE
    WHEN p_page_table = 'daybook_pages' THEN 'DB-' || v_page_no
    ELSE v_page_no
  END;

  IF p_page_table = 'daily_pages' THEN
    INSERT INTO public.ledger_entries (
      account_id, debit, credit, page_no, detail, reference, entry_date, created_at
    )
    SELECT
      e.account_id,
      e.debit,
      e.credit,
      v_formatted_page_no,
      e.detail,
      e.reference,
      v_work_date,
      e.created_at
    FROM public.daily_entries e
    WHERE e.page_id = p_page_id
    ORDER BY e.created_at ASC;
  ELSE
    INSERT INTO public.ledger_entries (
      account_id, debit, credit, page_no, detail, reference, entry_date, created_at
    )
    SELECT
      e.account_id,
      e.debit,
      e.credit,
      v_formatted_page_no,
      e.detail,
      e.reference,
      v_work_date,
      e.created_at
    FROM public.daybook_entries e
    WHERE e.page_id = p_page_id
    ORDER BY e.created_at ASC;
  END IF;

  GET DIAGNOSTICS v_inserted_count = ROW_COUNT;
  IF v_inserted_count = 0 THEN
    RAISE EXCEPTION 'No entries to transfer' USING ERRCODE = 'P0001';
  END IF;

  IF p_page_table = 'daily_pages' THEN
    UPDATE public.daily_pages SET is_transferred = true WHERE id = p_page_id;
  ELSE
    UPDATE public.daybook_pages SET is_transferred = true WHERE id = p_page_id;
  END IF;
END;
$$;

-- 3. Atomic cascade deletion of an account and all associated entries
CREATE OR REPLACE FUNCTION public.delete_account_cascade(p_account_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  PERFORM set_config('admn.allow_locked_entry_mutation', 'on', true);

  DELETE FROM public.daily_entries WHERE account_id = p_account_id;
  DELETE FROM public.daybook_entries WHERE account_id = p_account_id;
  DELETE FROM public.ledger_entries WHERE account_id = p_account_id;
  DELETE FROM public.accounts WHERE id = p_account_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Account not found' USING ERRCODE = 'P0001';
  END IF;
END;
$$;

-- 4. Atomic deletion of an un-transferred daily or daybook page
CREATE OR REPLACE FUNCTION public.delete_work_page(p_page_table text, p_page_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_is_transferred boolean;
BEGIN
  IF p_page_table = 'daily_pages' THEN
    SELECT is_transferred INTO v_is_transferred
      FROM public.daily_pages
      WHERE id = p_page_id
      FOR UPDATE;
  ELSIF p_page_table = 'daybook_pages' THEN
    SELECT is_transferred INTO v_is_transferred
      FROM public.daybook_pages
      WHERE id = p_page_id
      FOR UPDATE;
  ELSE
    RAISE EXCEPTION 'Invalid page table: %', p_page_table USING ERRCODE = 'P0001';
  END IF;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Page not found' USING ERRCODE = 'P0001';
  END IF;

  IF v_is_transferred THEN
    RAISE EXCEPTION 'Cannot delete a transferred page' USING ERRCODE = 'P0001';
  END IF;

  IF p_page_table = 'daily_pages' THEN
    DELETE FROM public.daily_entries WHERE page_id = p_page_id;
    DELETE FROM public.daily_pages WHERE id = p_page_id;
  ELSE
    DELETE FROM public.daybook_entries WHERE page_id = p_page_id;
    DELETE FROM public.daybook_pages WHERE id = p_page_id;
  END IF;
END;
$$;

-- 5. Atomic wipe of all application data
CREATE OR REPLACE FUNCTION public.wipe_all_data()
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  PERFORM set_config('admn.allow_locked_entry_mutation', 'on', true);

  DELETE FROM public.ledger_entries WHERE id IS NOT NULL;
  DELETE FROM public.daily_entries WHERE id IS NOT NULL;
  DELETE FROM public.daybook_entries WHERE id IS NOT NULL;
  DELETE FROM public.daily_pages WHERE id IS NOT NULL;
  DELETE FROM public.daybook_pages WHERE id IS NOT NULL;
  DELETE FROM public.accounts WHERE id IS NOT NULL;
  DELETE FROM public.folders WHERE id IS NOT NULL;
END;
$$;

-- 6. Atomic backup restore (optional wipe + ordered upserts in a single transaction)
CREATE OR REPLACE FUNCTION public.restore_backup(p_backup jsonb, p_mode text DEFAULT 'merge')
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_daily_seq text;
  v_daybook_seq text;
  v_max_page_no bigint;
BEGIN
  IF p_mode NOT IN ('merge', 'replace') THEN
    RAISE EXCEPTION 'Invalid restore mode: %', p_mode USING ERRCODE = 'P0001';
  END IF;

  IF p_backup IS NULL OR jsonb_typeof(p_backup) <> 'object' THEN
    RAISE EXCEPTION 'Invalid backup payload' USING ERRCODE = 'P0001';
  END IF;

  PERFORM set_config('admn.allow_locked_entry_mutation', 'on', true);

  IF p_mode = 'replace' THEN
    PERFORM public.wipe_all_data();
  END IF;

  -- 1. Folders
  IF jsonb_typeof(p_backup->'folders') = 'array' AND jsonb_array_length(p_backup->'folders') > 0 THEN
    INSERT INTO public.folders (id, name)
    SELECT r.id, r.name
    FROM jsonb_populate_recordset(NULL::public.folders, p_backup->'folders') AS r
    ON CONFLICT (id) DO UPDATE SET
      name = EXCLUDED.name;
  END IF;

  -- 2. Accounts
  IF jsonb_typeof(p_backup->'accounts') = 'array' AND jsonb_array_length(p_backup->'accounts') > 0 THEN
    INSERT INTO public.accounts (
      id, name, father_name, area, phone, reference_person, cnic, crop, note, folder_id, status
    )
    SELECT
      r.id,
      r.name,
      r.father_name,
      r.area,
      r.phone,
      r.reference_person,
      r.cnic,
      r.crop,
      r.note,
      r.folder_id,
      COALESCE(r.status, 'Active')
    FROM jsonb_populate_recordset(NULL::public.accounts, p_backup->'accounts') AS r
    ON CONFLICT (id) DO UPDATE SET
      name = EXCLUDED.name,
      father_name = EXCLUDED.father_name,
      area = EXCLUDED.area,
      phone = EXCLUDED.phone,
      reference_person = EXCLUDED.reference_person,
      cnic = EXCLUDED.cnic,
      crop = EXCLUDED.crop,
      note = EXCLUDED.note,
      folder_id = EXCLUDED.folder_id,
      status = EXCLUDED.status;
  END IF;

  -- 3. Master Ledger Entries
  IF jsonb_typeof(p_backup->'entries') = 'array' AND jsonb_array_length(p_backup->'entries') > 0 THEN
    INSERT INTO public.ledger_entries (
      id, account_id, debit, credit, page_no, detail, reference, entry_date, created_at
    )
    SELECT
      r.id,
      r.account_id,
      COALESCE(r.debit, 0),
      COALESCE(r.credit, 0),
      r.page_no,
      r.detail,
      r.reference,
      r.entry_date,
      COALESCE(r.created_at, now())
    FROM jsonb_populate_recordset(NULL::public.ledger_entries, p_backup->'entries') AS r
    ON CONFLICT (id) DO UPDATE SET
      account_id = EXCLUDED.account_id,
      debit = EXCLUDED.debit,
      credit = EXCLUDED.credit,
      page_no = EXCLUDED.page_no,
      detail = EXCLUDED.detail,
      reference = EXCLUDED.reference,
      entry_date = EXCLUDED.entry_date,
      created_at = EXCLUDED.created_at;
  END IF;

  -- 4. Entry Book Pages
  IF jsonb_typeof(p_backup->'dailyPages') = 'array' AND jsonb_array_length(p_backup->'dailyPages') > 0 THEN
    INSERT INTO public.daily_pages (id, work_date, page_no, is_transferred)
    SELECT r.id, r.work_date, r.page_no, COALESCE(r.is_transferred, false)
    FROM jsonb_populate_recordset(NULL::public.daily_pages, p_backup->'dailyPages') AS r
    ON CONFLICT (id) DO UPDATE SET
      work_date = EXCLUDED.work_date,
      page_no = EXCLUDED.page_no,
      is_transferred = EXCLUDED.is_transferred;
  END IF;

  -- 5. Entry Book Entries
  IF jsonb_typeof(p_backup->'dailyEntries') = 'array' AND jsonb_array_length(p_backup->'dailyEntries') > 0 THEN
    INSERT INTO public.daily_entries (
      id, page_id, account_id, detail, reference, debit, credit, created_at
    )
    SELECT
      r.id,
      r.page_id,
      r.account_id,
      r.detail,
      r.reference,
      COALESCE(r.debit, 0),
      COALESCE(r.credit, 0),
      COALESCE(r.created_at, now())
    FROM jsonb_populate_recordset(NULL::public.daily_entries, p_backup->'dailyEntries') AS r
    ON CONFLICT (id) DO UPDATE SET
      page_id = EXCLUDED.page_id,
      account_id = EXCLUDED.account_id,
      detail = EXCLUDED.detail,
      reference = EXCLUDED.reference,
      debit = EXCLUDED.debit,
      credit = EXCLUDED.credit,
      created_at = EXCLUDED.created_at;
  END IF;

  -- 6. Day Book Pages
  IF jsonb_typeof(p_backup->'daybookPages') = 'array' AND jsonb_array_length(p_backup->'daybookPages') > 0 THEN
    INSERT INTO public.daybook_pages (id, work_date, page_no, is_transferred)
    SELECT r.id, r.work_date, r.page_no, COALESCE(r.is_transferred, false)
    FROM jsonb_populate_recordset(NULL::public.daybook_pages, p_backup->'daybookPages') AS r
    ON CONFLICT (id) DO UPDATE SET
      work_date = EXCLUDED.work_date,
      page_no = EXCLUDED.page_no,
      is_transferred = EXCLUDED.is_transferred;
  END IF;

  -- 7. Day Book Entries
  IF jsonb_typeof(p_backup->'daybookEntries') = 'array' AND jsonb_array_length(p_backup->'daybookEntries') > 0 THEN
    INSERT INTO public.daybook_entries (
      id, page_id, account_id, detail, reference, debit, credit, created_at
    )
    SELECT
      r.id,
      r.page_id,
      r.account_id,
      r.detail,
      r.reference,
      COALESCE(r.debit, 0),
      COALESCE(r.credit, 0),
      COALESCE(r.created_at, now())
    FROM jsonb_populate_recordset(NULL::public.daybook_entries, p_backup->'daybookEntries') AS r
    ON CONFLICT (id) DO UPDATE SET
      page_id = EXCLUDED.page_id,
      account_id = EXCLUDED.account_id,
      detail = EXCLUDED.detail,
      reference = EXCLUDED.reference,
      debit = EXCLUDED.debit,
      credit = EXCLUDED.credit,
      created_at = EXCLUDED.created_at;
  END IF;

  -- Keep auto-incrementing page_no sequences in sync after explicit restores
  v_daily_seq := pg_get_serial_sequence('public.daily_pages', 'page_no');
  IF v_daily_seq IS NOT NULL THEN
    SELECT MAX(page_no::bigint) INTO v_max_page_no FROM public.daily_pages;
    IF v_max_page_no IS NOT NULL THEN
      PERFORM setval(v_daily_seq, v_max_page_no, true);
    ELSE
      PERFORM setval(v_daily_seq, 1, false);
    END IF;
  END IF;

  v_daybook_seq := pg_get_serial_sequence('public.daybook_pages', 'page_no');
  IF v_daybook_seq IS NOT NULL THEN
    SELECT MAX(page_no::bigint) INTO v_max_page_no FROM public.daybook_pages;
    IF v_max_page_no IS NOT NULL THEN
      PERFORM setval(v_daybook_seq, v_max_page_no, true);
    ELSE
      PERFORM setval(v_daybook_seq, 1, false);
    END IF;
  END IF;
END;
$$;
