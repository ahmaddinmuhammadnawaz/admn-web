-- 013: soft-delete accounts.
-- A deleted account keeps ALL its entries (daily, daybook, ledger). It only gets
-- deleted_at set, so it can be listed and restored. `status` (Active/Closed) is
-- untouched, so a restored account returns exactly as it was.

ALTER TABLE public.accounts
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_accounts_deleted_at
  ON public.accounts (deleted_at);

CREATE OR REPLACE FUNCTION public.soft_delete_account(p_account_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  UPDATE public.accounts
     SET deleted_at = now()
   WHERE id = p_account_id AND deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Account not found or already deleted' USING ERRCODE = 'P0001';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.restore_account(p_account_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  UPDATE public.accounts
     SET deleted_at = NULL
   WHERE id = p_account_id AND deleted_at IS NOT NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Account not found or not deleted' USING ERRCODE = 'P0001';
  END IF;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.soft_delete_account(uuid) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.soft_delete_account(uuid) TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.restore_account(uuid) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.restore_account(uuid) TO authenticated, service_role;

-- Safety net: no NEW daily/daybook entry may point at a deleted account.
-- Existing entries are never touched. Backup restore bypasses this check.
CREATE OR REPLACE FUNCTION public.block_entry_for_deleted_account()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF current_setting('admn.allow_locked_entry_mutation', true) = 'on' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.account_id IS NOT DISTINCT FROM OLD.account_id THEN
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM public.accounts WHERE id = NEW.account_id AND deleted_at IS NOT NULL) THEN
    RAISE EXCEPTION 'This account is deleted. Restore it before adding entries.' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_daily_entries_block_deleted_account ON public.daily_entries;
CREATE TRIGGER trg_daily_entries_block_deleted_account
  BEFORE INSERT OR UPDATE OF account_id ON public.daily_entries
  FOR EACH ROW EXECUTE FUNCTION public.block_entry_for_deleted_account();

DROP TRIGGER IF EXISTS trg_daybook_entries_block_deleted_account ON public.daybook_entries;
CREATE TRIGGER trg_daybook_entries_block_deleted_account
  BEFORE INSERT OR UPDATE OF account_id ON public.daybook_entries
  FOR EACH ROW EXECUTE FUNCTION public.block_entry_for_deleted_account();

-- Backup/restore must carry deleted_at (otherwise a restore would "undelete" accounts).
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
  IF jsonb_typeof(p_backup->'folders') = 'array' AND jsonb_array_length(p_backup->'folders') > 0 THEN
    INSERT INTO public.folders (id, name)
    SELECT r.id, r.name
    FROM jsonb_populate_recordset(NULL::public.folders, p_backup->'folders') AS r
    ON CONFLICT (id) DO UPDATE SET
      name = EXCLUDED.name;
  END IF;
  IF jsonb_typeof(p_backup->'accounts') = 'array' AND jsonb_array_length(p_backup->'accounts') > 0 THEN
    INSERT INTO public.accounts (
      id, name, father_name, area, phone, reference_person, cnic, crop, note, folder_id, status, deleted_at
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
      COALESCE(r.status, 'Active'),
      r.deleted_at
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
      status = EXCLUDED.status,
      deleted_at = EXCLUDED.deleted_at;
  END IF;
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
  IF jsonb_typeof(p_backup->'dailyPages') = 'array' AND jsonb_array_length(p_backup->'dailyPages') > 0 THEN
    INSERT INTO public.daily_pages (id, work_date, page_no, is_transferred)
    SELECT r.id, r.work_date, r.page_no, COALESCE(r.is_transferred, false)
    FROM jsonb_populate_recordset(NULL::public.daily_pages, p_backup->'dailyPages') AS r
    ON CONFLICT (id) DO UPDATE SET
      work_date = EXCLUDED.work_date,
      page_no = EXCLUDED.page_no,
      is_transferred = EXCLUDED.is_transferred;
  END IF;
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
  IF jsonb_typeof(p_backup->'daybookPages') = 'array' AND jsonb_array_length(p_backup->'daybookPages') > 0 THEN
    INSERT INTO public.daybook_pages (id, work_date, page_no, is_transferred)
    SELECT r.id, r.work_date, r.page_no, COALESCE(r.is_transferred, false)
    FROM jsonb_populate_recordset(NULL::public.daybook_pages, p_backup->'daybookPages') AS r
    ON CONFLICT (id) DO UPDATE SET
      work_date = EXCLUDED.work_date,
      page_no = EXCLUDED.page_no,
      is_transferred = EXCLUDED.is_transferred;
  END IF;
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
