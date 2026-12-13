-- =====================================================================
-- 003_admin_reopen_and_links.sql
-- 1. Link every ledger row to the page/entry it was transferred from
-- 2. Make transfer idempotent (can never create duplicates)
-- 3. reopen_page(): safely un-transfer a page
-- 4. Admin helpers + audit log, locked to the service_role
-- Run in the Supabase SQL editor. Take a backup first.
-- =====================================================================

-- ---------- 1. Link columns -------------------------------------------
ALTER TABLE public.ledger_entries
  ADD COLUMN IF NOT EXISTS source_table    text,
  ADD COLUMN IF NOT EXISTS source_page_id  uuid,
  ADD COLUMN IF NOT EXISTS source_entry_id uuid;

ALTER TABLE public.ledger_entries
  DROP CONSTRAINT IF EXISTS ledger_entries_source_table_chk;
ALTER TABLE public.ledger_entries
  ADD CONSTRAINT ledger_entries_source_table_chk
  CHECK (source_table IS NULL OR source_table IN ('daily_pages', 'daybook_pages'));

CREATE INDEX IF NOT EXISTS idx_ledger_entries_source_page
  ON public.ledger_entries (source_table, source_page_id);

-- ---------- 1b. Backfill existing rows ---------------------------------
-- transfer_page_to_ledger copied created_at from the page entry, so
-- (page + account + debit + credit + created_at) identifies the source row.
UPDATE public.ledger_entries l
SET source_table = 'daily_pages',
    source_page_id = e.page_id,
    source_entry_id = e.id
FROM public.daily_entries e
JOIN public.daily_pages p ON p.id = e.page_id
WHERE l.source_page_id IS NULL
  AND l.page_no    = p.page_no::text
  AND l.entry_date = p.work_date
  AND l.account_id = e.account_id
  AND l.debit      = e.debit
  AND l.credit     = e.credit
  AND l.created_at = e.created_at;

UPDATE public.ledger_entries l
SET source_table = 'daybook_pages',
    source_page_id = e.page_id,
    source_entry_id = e.id
FROM public.daybook_entries e
JOIN public.daybook_pages p ON p.id = e.page_id
WHERE l.source_page_id IS NULL
  AND l.page_no    = 'DB-' || p.page_no::text
  AND l.entry_date = p.work_date
  AND l.account_id = e.account_id
  AND l.debit      = e.debit
  AND l.credit     = e.credit
  AND l.created_at = e.created_at;

-- ---------- 2. Idempotent transfer -------------------------------------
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
      FROM public.daily_pages WHERE id = p_page_id FOR UPDATE;
  ELSIF p_page_table = 'daybook_pages' THEN
    SELECT work_date, page_no::text, is_transferred
      INTO v_work_date, v_page_no, v_is_transferred
      FROM public.daybook_pages WHERE id = p_page_id FOR UPDATE;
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

  -- Safety net: a page owns its ledger rows. Anything still linked to it
  -- (e.g. the page was re-opened by hand in the database) is replaced,
  -- never added to.
  DELETE FROM public.ledger_entries
   WHERE source_table = p_page_table AND source_page_id = p_page_id;

  IF p_page_table = 'daily_pages' THEN
    INSERT INTO public.ledger_entries (
      account_id, debit, credit, page_no, detail, reference, entry_date, created_at,
      source_table, source_page_id, source_entry_id
    )
    SELECT e.account_id, e.debit, e.credit, v_formatted_page_no, e.detail, e.reference,
           v_work_date, e.created_at, p_page_table, p_page_id, e.id
    FROM public.daily_entries e
    WHERE e.page_id = p_page_id
    ORDER BY e.created_at ASC;
  ELSE
    INSERT INTO public.ledger_entries (
      account_id, debit, credit, page_no, detail, reference, entry_date, created_at,
      source_table, source_page_id, source_entry_id
    )
    SELECT e.account_id, e.debit, e.credit, v_formatted_page_no, e.detail, e.reference,
           v_work_date, e.created_at, p_page_table, p_page_id, e.id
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

-- ---------- 3. Reopen (also repairs "open page + stale ledger copies") --
CREATE OR REPLACE FUNCTION public.reopen_page(p_page_table text, p_page_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_is_transferred boolean;
  v_deleted integer := 0;
BEGIN
  IF p_page_table = 'daily_pages' THEN
    SELECT is_transferred INTO v_is_transferred
      FROM public.daily_pages WHERE id = p_page_id FOR UPDATE;
  ELSIF p_page_table = 'daybook_pages' THEN
    SELECT is_transferred INTO v_is_transferred
      FROM public.daybook_pages WHERE id = p_page_id FOR UPDATE;
  ELSE
    RAISE EXCEPTION 'Invalid page table: %', p_page_table USING ERRCODE = 'P0001';
  END IF;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Page not found' USING ERRCODE = 'P0001';
  END IF;

  DELETE FROM public.ledger_entries
   WHERE source_table = p_page_table AND source_page_id = p_page_id;
  GET DIAGNOSTICS v_deleted = ROW_COUNT;

  IF v_is_transferred THEN
    -- A transferred page always has >= 1 ledger row. Zero means the rows
    -- were never linked (old data the backfill could not match). Refuse,
    -- otherwise the page and its old ledger copies would both be counted.
    IF v_deleted = 0 THEN
      RAISE EXCEPTION 'No linked ledger entries found for this page. Run the orphan check in migration 003 first.'
        USING ERRCODE = 'P0001';
    END IF;
    IF p_page_table = 'daily_pages' THEN
      UPDATE public.daily_pages SET is_transferred = false WHERE id = p_page_id;
    ELSE
      UPDATE public.daybook_pages SET is_transferred = false WHERE id = p_page_id;
    END IF;
  ELSIF v_deleted = 0 THEN
    RAISE EXCEPTION 'Page is already open and has no stale ledger copies' USING ERRCODE = 'P0001';
  END IF;

  RETURN v_deleted;
END;
$$;

-- ---------- 4. Admin helpers -------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_list_pages(p_page_table text, p_limit integer DEFAULT 60)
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
      ORDER BY p.work_date DESC
      LIMIT p_limit;
  ELSIF p_page_table = 'daybook_pages' THEN
    RETURN QUERY
      SELECT p.id, p.work_date, p.page_no::text, p.is_transferred,
             (SELECT count(*) FROM public.daybook_entries e WHERE e.page_id = p.id),
             (SELECT count(*) FROM public.ledger_entries l
               WHERE l.source_table = 'daybook_pages' AND l.source_page_id = p.id)
      FROM public.daybook_pages p
      ORDER BY p.work_date DESC
      LIMIT p_limit;
  ELSE
    RAISE EXCEPTION 'Invalid page table: %', p_page_table USING ERRCODE = 'P0001';
  END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS public.admin_audit_log (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  actor      text,
  action     text NOT NULL,
  details    jsonb
);
ALTER TABLE public.admin_audit_log ENABLE ROW LEVEL SECURITY;  -- no policies = service_role only
REVOKE ALL ON public.admin_audit_log FROM anon, authenticated;

-- restore_backup (replace mode) no longer calls wipe_all_data(), so the
-- wipe can be locked to the service role. Also carries the new link columns.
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
    DELETE FROM public.ledger_entries WHERE id IS NOT NULL;
    DELETE FROM public.daily_entries WHERE id IS NOT NULL;
    DELETE FROM public.daybook_entries WHERE id IS NOT NULL;
    DELETE FROM public.daily_pages WHERE id IS NOT NULL;
    DELETE FROM public.daybook_pages WHERE id IS NOT NULL;
    DELETE FROM public.accounts WHERE id IS NOT NULL;
    DELETE FROM public.folders WHERE id IS NOT NULL;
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
  IF jsonb_typeof(p_backup->'entries') = 'array' AND jsonb_array_length(p_backup->'entries') > 0 THEN
    INSERT INTO public.ledger_entries (
      id, account_id, debit, credit, page_no, detail, reference, entry_date, created_at,
      source_table, source_page_id, source_entry_id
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
      COALESCE(r.created_at, now()),
      r.source_table,
      r.source_page_id,
      r.source_entry_id
    FROM jsonb_populate_recordset(NULL::public.ledger_entries, p_backup->'entries') AS r
    ON CONFLICT (id) DO UPDATE SET
      account_id = EXCLUDED.account_id,
      debit = EXCLUDED.debit,
      credit = EXCLUDED.credit,
      page_no = EXCLUDED.page_no,
      detail = EXCLUDED.detail,
      reference = EXCLUDED.reference,
      entry_date = EXCLUDED.entry_date,
      created_at = EXCLUDED.created_at,
      source_table = EXCLUDED.source_table,
      source_page_id = EXCLUDED.source_page_id,
      source_entry_id = EXCLUDED.source_entry_id;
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

-- ---------- 5. Lock the dangerous functions ----------------------------
-- Only the server (service_role key, never sent to the browser) can run these.
REVOKE EXECUTE ON FUNCTION public.wipe_all_data()                    FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.reopen_page(text, uuid)            FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.admin_list_pages(text, integer)    FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.wipe_all_data()                    TO service_role;
GRANT  EXECUTE ON FUNCTION public.reopen_page(text, uuid)            TO service_role;
GRANT  EXECUTE ON FUNCTION public.admin_list_pages(text, integer)    TO service_role;

-- =====================================================================
-- RUN THESE CHECKS AFTER THE MIGRATION (read-only)
-- =====================================================================
-- A) Open pages that still have ledger copies (the duplicates you saw).
--    These are double-counted right now. Fix: use "Repair" in the admin page.
--
-- SELECT 'daily' AS kind, p.id, p.work_date, p.page_no, count(*) AS stale_ledger_rows
-- FROM daily_pages p JOIN ledger_entries l ON l.source_table='daily_pages' AND l.source_page_id=p.id
-- WHERE p.is_transferred = false GROUP BY p.id, p.work_date, p.page_no
-- UNION ALL
-- SELECT 'daybook', p.id, p.work_date, p.page_no, count(*)
-- FROM daybook_pages p JOIN ledger_entries l ON l.source_table='daybook_pages' AND l.source_page_id=p.id
-- WHERE p.is_transferred = false GROUP BY p.id, p.work_date, p.page_no;
--
-- B) Ledger rows that look like page transfers but could not be linked
--    (e.g. the page was edited by hand after transfer). Review each one.
--
-- SELECT l.id, l.page_no, l.entry_date, l.account_id, l.debit, l.credit
-- FROM ledger_entries l
-- WHERE l.source_page_id IS NULL
--   AND (EXISTS (SELECT 1 FROM daily_pages p   WHERE l.page_no = p.page_no::text AND l.entry_date = p.work_date)
--     OR EXISTS (SELECT 1 FROM daybook_pages p WHERE l.page_no = 'DB-' || p.page_no::text AND l.entry_date = p.work_date));
