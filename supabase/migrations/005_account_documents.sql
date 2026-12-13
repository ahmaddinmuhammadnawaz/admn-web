-- 005: pictures (contract pages etc.) attached to an account.
-- Private storage bucket + a table that keeps the order of the pages.

-- ---------- Storage bucket (private) ------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('account-documents', 'account-documents', false, 5242880,
        ARRAY['image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO UPDATE
  SET public = false,
      file_size_limit = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "account_documents_read"   ON storage.objects;
DROP POLICY IF EXISTS "account_documents_insert" ON storage.objects;
DROP POLICY IF EXISTS "account_documents_delete" ON storage.objects;

CREATE POLICY "account_documents_read" ON storage.objects
  FOR SELECT TO authenticated USING (bucket_id = 'account-documents');
CREATE POLICY "account_documents_insert" ON storage.objects
  FOR INSERT TO authenticated WITH CHECK (bucket_id = 'account-documents');
CREATE POLICY "account_documents_delete" ON storage.objects
  FOR DELETE TO authenticated USING (bucket_id = 'account-documents');

-- ---------- Table ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.account_documents (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id   uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  storage_path text NOT NULL UNIQUE,
  file_name    text,
  size_bytes   integer,
  sort_order   integer NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_account_documents_account
  ON public.account_documents (account_id, sort_order, created_at);

ALTER TABLE public.account_documents ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "account_documents_all" ON public.account_documents;
CREATE POLICY "account_documents_all" ON public.account_documents
  FOR ALL TO authenticated USING (true) WITH CHECK (true);
