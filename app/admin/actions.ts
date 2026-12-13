'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/utils/supabase/server'
import { createAdminClient } from '@/utils/supabase/admin'
import {
  checkPassphrase,
  endAdminSession,
  getAdminUser,
  startAdminSession,
} from '@/utils/admin-session'
import { isRealDate } from '@/utils/date'

type Result = { success: true; message?: string } | { success?: false; error: string }
const SESSION_ERR = 'Admin session expired. Reload the page and unlock again.'

type Admin = { id: string; email?: string }
async function audit(actor: Admin, action: string, details: Record<string, unknown>) {
  const db = createAdminClient()
  const { error } = await db
    .from('admin_audit_log')
    .insert({ actor: actor.email ?? actor.id, action, details })
  if (error) console.error('Audit log failed:', error)
  return !error
}

/* ---------- session ---------- */
const MAX_ATTEMPTS = 5
const WINDOW_MS = 15 * 60 * 1000

// Each try is recorded BEFORE the passphrase is checked, so parallel requests
// cannot slip past the limit. A successful unlock resets the count.
// If the log cannot be read or written, the unlock is refused.
async function reserveUnlockAttempt(actor: string) {
  const db = createAdminClient()
  const windowStart = new Date(Date.now() - WINDOW_MS).toISOString()
  const { data: last, error: lastErr } = await db
    .from('admin_audit_log')
    .select('created_at')
    .eq('actor', actor)
    .eq('action', 'unlock')
    .gte('created_at', windowStart)
    .order('created_at', { ascending: false })
    .limit(1)
  if (lastErr) return false
  const since = last?.[0]?.created_at ?? windowStart
  const count = async () => {
    const { count: n, error } = await db
      .from('admin_audit_log')
      .select('id', { count: 'exact', head: true })
      .eq('actor', actor)
      .eq('action', 'unlock_attempt')
      .gt('created_at', since)
    return error || n === null ? Infinity : n
  }
  if ((await count()) >= MAX_ATTEMPTS) return false
  const { error } = await db.from('admin_audit_log').insert({ actor, action: 'unlock_attempt', details: {} })
  if (error) return false
  return (await count()) <= MAX_ATTEMPTS
}


export async function unlockAdmin(
  _prev: { error: string | null },
  formData: FormData
): Promise<{ error: string | null }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Not signed in.' }

  if (!(await reserveUnlockAttempt(user.email ?? user.id))) {
    return { error: 'Too many attempts. Wait 15 minutes and try again.' }
  }
  const ok = checkPassphrase(String(formData.get('passphrase') ?? ''))
  if (!ok) {
    await new Promise((r) => setTimeout(r, 1500)) // slow down guessing
    try {
      await audit({ id: user.id, email: user.email }, 'unlock_failed', {})
    } catch {}
    return { error: 'Incorrect passphrase.' }
  }
  const started = await startAdminSession({ id: user.id, email: user.email })
  if (!started) return { error: 'Admin access is not available for this account.' }
  try {
    await audit({ id: user.id, email: user.email }, 'unlock', {})
  } catch {}
  return { error: null } // cookie set => Next re-renders the page unlocked
}

export async function lockAdmin() {
  await endAdminSession()
  revalidatePath('/', 'layout')
}

/* ---------- reopen / repair a page ---------- */

export async function reopenPage(pageTable: string, pageId: string): Promise<Result> {
  const admin = await getAdminUser()
  if (!admin) return { error: SESSION_ERR }
  if (pageTable !== 'daily_pages' && pageTable !== 'daybook_pages') {
    return { error: 'Invalid page type.' }
  }
  const db = createAdminClient()
  const { data, error } = await db.rpc('reopen_page', {
    p_page_table: pageTable,
    p_page_id: pageId,
  })
  if (error) return { error: error.message }
  const removed = Number(data ?? 0)
  await audit(admin, 'reopen_page', { pageTable, pageId, ledgerRowsRemoved: removed })
  revalidatePath('/', 'layout')
  return {
    success: true,
    message: `Page is open. ${removed} ledger entr${removed === 1 ? 'y was' : 'ies were'} removed. Edit the page, then transfer it again as usual.`,
  }
}

/* ---------- ledger editor ---------- */

function parseLedgerForm(fd: FormData) {
  const account_id = String(fd.get('account_id') ?? '').trim()
  if (!account_id) throw new Error('Account is required')
  const type = fd.get('type')
  if (type !== 'Debit' && type !== 'Credit') throw new Error('Type must be Debit or Credit')
  const raw = String(fd.get('amount') ?? '').trim()
  const amount = Math.round(Number(raw) * 100) / 100
  if (!raw || !Number.isFinite(amount) || amount <= 0) {
    throw new Error('Amount must be a number greater than 0')
  }
  const entry_date = String(fd.get('entry_date') ?? '').trim()
  if (!isRealDate(entry_date)) {
    throw new Error('A valid date is required')
  }
  return {
    account_id,
    debit: type === 'Debit' ? amount : 0,
    credit: type === 'Credit' ? amount : 0,
    entry_date,
    page_no: String(fd.get('page_no') ?? '').trim() || 'MANUAL',
    detail: String(fd.get('detail') ?? '').trim() || null,
    reference: String(fd.get('reference') ?? '').trim() || null,
  }
}

export async function addLedgerEntry(fd: FormData): Promise<Result> {
  const admin = await getAdminUser()
  if (!admin) return { error: SESSION_ERR }
  try {
    const row = parseLedgerForm(fd)
    const db = createAdminClient()
    const { data, error } = await db.from('ledger_entries').insert(row).select().single()
    if (error) return { error: error.message }
    await audit(admin, 'ledger_add', { after: data })
    revalidatePath('/', 'layout')
    return { success: true }
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Failed to add entry' }
  }
}

export async function updateLedgerEntry(id: string, fd: FormData): Promise<Result> {
  const admin = await getAdminUser()
  if (!admin) return { error: SESSION_ERR }
  try {
    const row = parseLedgerForm(fd)
    const db = createAdminClient()
    const { data: before, error: readErr } = await db
      .from('ledger_entries').select('*').eq('id', id).single()
    if (readErr || !before) return { error: 'Entry not found' }
    const { data: after, error } = await db
      .from('ledger_entries').update(row).eq('id', id).select().single()
    if (error) return { error: error.message }
    await audit(admin, 'ledger_update', { before, after })
    revalidatePath('/', 'layout')
    return { success: true }
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Failed to update entry' }
  }
}

export async function deleteLedgerEntry(id: string): Promise<Result> {
  const admin = await getAdminUser()
  if (!admin) return { error: SESSION_ERR }
  const db = createAdminClient()
  const { data: before, error: readErr } = await db
    .from('ledger_entries').select('*').eq('id', id).single()
  if (readErr || !before) return { error: 'Entry not found' }
  const { error } = await db.from('ledger_entries').delete().eq('id', id)
  if (error) return { error: error.message }
  await audit(admin, 'ledger_delete', { before }) // full row kept so it can be re-added
  revalidatePath('/', 'layout')
  return { success: true }
}

/* ---------- wipe ---------- */

export async function wipeAllData(confirmPhrase?: string): Promise<Result> {
  const admin = await getAdminUser()
  if (!admin) return { error: SESSION_ERR }
  if (confirmPhrase !== 'WIPE DATA') {
    return { error: 'Confirmation failed. Type WIPE DATA exactly.' }
  }
  // The audit row must exist BEFORE we destroy anything.
  const logged = await audit(admin, 'wipe_all_data', {})
  if (!logged) return { error: 'Could not write the audit log, so nothing was deleted.' }
  const db = createAdminClient()
  // Collect every picture path first (Supabase returns max 1000 rows per request)
  const paths: string[] = []
  for (let from = 0; ; from += 1000) {
    const { data: docs, error: docsErr } = await db
      .from('account_documents')
      .select('storage_path')
      .order('id')
      .range(from, from + 999)
    if (docsErr) return { error: 'Could not list pictures, so nothing was deleted.' }
    paths.push(...docs.map((d) => d.storage_path))
    if (docs.length < 1000) break
  }
  // Wipe the database first; remove files only if that succeeded
  const { error } = await db.rpc('wipe_all_data')
  if (error) return { error: `Failed to wipe data: ${error.message}` }
  for (let i = 0; i < paths.length; i += 100) {
    const { error: rmErr } = await db.storage.from('account-documents').remove(paths.slice(i, i + 100))
    if (rmErr) console.error('Storage cleanup failed:', rmErr)
  }
  revalidatePath('/', 'layout')
  return { success: true }
}
