'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/utils/supabase/server'

const BUCKET = 'account-documents'
const MAX_DOCS = 20
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'

type Result = { success: true } | { success: false; error: string }

function refresh(accountId: string) {
  revalidatePath(`/account/${accountId}`)
  revalidatePath(`/account/${accountId}/edit`)
}

// Called by the browser AFTER it has uploaded the file straight to storage.
export async function registerAccountDocument(
  accountId: string,
  storagePath: string,
  fileName: string,
  sizeBytes: number
): Promise<Result> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { success: false, error: 'Unauthorized' }

  const validId = new RegExp(`^${UUID}$`, 'i').test(accountId)
  // Check the id first: it is used inside a RegExp below
  if (!validId) return { success: false, error: 'Invalid file path' }
  const validPath = new RegExp(`^${accountId}/${UUID}\\.jpg$`, 'i').test(storagePath)
  if (!validPath) return { success: false, error: 'Invalid file path' }

  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0 || sizeBytes > 5 * 1024 * 1024) {
    await supabase.storage.from(BUCKET).remove([storagePath])
    return { success: false, error: 'Invalid file size' }
  }

  const { data: rows, error: listErr } = await supabase
    .from('account_documents')
    .select('sort_order')
    .eq('account_id', accountId)
  if (listErr) {
    await supabase.storage.from(BUCKET).remove([storagePath])
    return { success: false, error: 'Could not save the picture' }
  }
  if ((rows?.length ?? 0) >= MAX_DOCS) {
    await supabase.storage.from(BUCKET).remove([storagePath])
    return { success: false, error: `Maximum ${MAX_DOCS} pictures per account` }
  }
  const next = (rows ?? []).reduce((m, r) => Math.max(m, r.sort_order ?? 0), -1) + 1

  const { error } = await supabase.from('account_documents').insert({
    account_id: accountId,
    storage_path: storagePath,
    file_name: (fileName || '').slice(0, 200) || null,
    size_bytes: Math.round(sizeBytes) || null,
    sort_order: next,
  })
  if (error) {
    console.error('Error saving account document:', error)
    await supabase.storage.from(BUCKET).remove([storagePath])
    return { success: false, error: 'Could not save the picture' }
  }
  refresh(accountId)
  return { success: true }
}

export async function deleteAccountDocument(docId: string, accountId: string): Promise<Result> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { success: false, error: 'Unauthorized' }

  const uuidRegex = new RegExp(`^${UUID}$`, 'i')
  if (!uuidRegex.test(docId) || !uuidRegex.test(accountId)) {
    return { success: false, error: 'Picture not found' }
  }

  const { data: doc, error: readErr } = await supabase
    .from('account_documents')
    .select('storage_path')
    .eq('id', docId)
    .eq('account_id', accountId)
    .single()
  if (readErr || !doc) return { success: false, error: 'Picture not found' }

  // Row first: a leftover file is harmless, a row pointing at a missing file is not.
  const { error } = await supabase
    .from('account_documents')
    .delete()
    .eq('id', docId)
    .eq('account_id', accountId)
  if (error) return { success: false, error: 'Could not delete the picture' }
  const { error: rmErr } = await supabase.storage.from(BUCKET).remove([doc.storage_path])
  if (rmErr) console.error('Storage cleanup failed:', rmErr)

  refresh(accountId)
  return { success: true }
}
