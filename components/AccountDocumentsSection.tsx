import { createClient } from '@/utils/supabase/server'
import AccountDocuments, { type AccountDoc } from './AccountDocuments'

const BUCKET = 'account-documents'

// Server component: loads the pictures and signs private URLs (valid 1 hour).
export default async function AccountDocumentsSection({
  accountId,
  editable = false,
}: {
  accountId: string
  editable?: boolean
}) {
  const supabase = await createClient()
  const { data: rows } = await supabase
    .from('account_documents')
    .select('id, storage_path, file_name')
    .eq('account_id', accountId)
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true })

  let documents: AccountDoc[] = []
  if (rows && rows.length > 0) {
    const { data: signed } = await supabase.storage
      .from(BUCKET)
      .createSignedUrls(rows.map((r) => r.storage_path), 3600)
    const urlByPath = new Map<string, string>()
    signed?.forEach((s) => {
      if (s.path && s.signedUrl) urlByPath.set(s.path, s.signedUrl)
    })
    documents = rows.flatMap((r) => {
      const url = urlByPath.get(r.storage_path)
      return url ? [{ id: r.id, url, name: r.file_name || 'Page' }] : []
    })
  }

  if (!editable && documents.length === 0) return null
  return <AccountDocuments accountId={accountId} documents={documents} editable={editable} />
}
