'use server'
import { createClient } from '@/utils/supabase/server'
import { createAdminClient } from '@/utils/supabase/admin'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { cookies } from 'next/headers'
import { fiscalYearOf, getFiscalStartMonth } from '@/utils/fiscal'
import { isRealDate } from '@/utils/date'
import { getAdminUser } from '@/utils/admin-session'
export async function addaccount(formData: FormData) {
  const supabase = await createClient()
  const folderId = formData.get('folder_id') as string
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Unauthorized')
  const newName = String(formData.get('name') ?? '').trim()
  if (!newName) throw new Error('Account name is required')
  const { data, error } = await supabase.from('accounts').insert({
    name: newName,
    father_name: (formData.get('father_name') as string) || null,
    area: (formData.get('area') as string) || null,
    phone: (formData.get('phone') as string) || null,
    reference_person: (formData.get('reference_person') as string) || null,
    cnic: (formData.get('cnic') as string) || null,
    crop: (formData.get('crop') as string) || null,
    note: (formData.get('note') as string) || null,
    folder_id: folderId === 'none' ? null : folderId, // Add this line
    status: 'Active',
  }).select().single()
  if (error) {
    console.error('Error adding Account:', error)
    throw new Error('Failed to add Account')
  }
  revalidatePath('/ledger')
  return data.id // RETURN the ID instead of redirecting
}

export async function signOut() {
  const supabase = await createClient()
  await supabase.auth.signOut({ scope: 'local' })
  redirect('/login')
}

export async function toggleAccountStatus(
  accountId: string,
  newStatus: 'Active' | 'Closed'
): Promise<{ error?: string }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Unauthorized' }
  if (newStatus !== 'Active' && newStatus !== 'Closed') return { error: 'Invalid status' }

  // The database enforces the closing rules (migration 015):
  // all entries transferred to the ledger AND ledger balance = 0.
  const { error } = await supabase
    .from('accounts')
    .update({ status: newStatus })
    .eq('id', accountId)
  if (error) {
    console.error('Error updating status:', error)
    return { error: error.code === 'P0001' ? error.message : 'Failed to update status' }
  }
  // Refresh both the specific ledger page and the main dashboard
  revalidatePath(`/account/${accountId}`)
  revalidatePath('/ledger')
  return {}
}
export async function changePassword(formData: FormData) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Unauthorized')
  const oldPassword = formData.get('oldPassword') as string
  const newPassword = formData.get('newPassword') as string
  const confirmPassword = formData.get('confirmPassword') as string
  if (newPassword !== confirmPassword) {
    return redirect('/settings?error=' + encodeURIComponent('Passwords do not match'))
  }
  if (!newPassword || newPassword.length < 6) {
    return redirect('/settings?error=' + encodeURIComponent('New password must be at least 6 characters'))
  }
  // Verify the old password is correct
  const { error: signInError } = await supabase.auth.signInWithPassword({
    email: user.email!,
    password: oldPassword,
  })
  if (signInError) {
    return redirect('/settings?error=' + encodeURIComponent('Old password is incorrect'))
  }
  // Set the new password
  const { error: updateError } = await supabase.auth.updateUser({
    password: newPassword,
  })
  if (updateError) {
    return redirect(`/settings?error=${encodeURIComponent(updateError.message)}`)
  }
  return redirect('/settings?success=' + encodeURIComponent('Password updated successfully'))
}

export async function deleteAccount(accountId: string): Promise<{ error: string } | void> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Unauthorized')
  // Soft delete: the account (and all its entries and documents) stays in the database.
  const { error } = await supabase.rpc('soft_delete_account', {
    p_account_id: accountId,
  })
  if (error) {
    console.error('Error deleting account:', error)
    return { error: error.code === 'P0001' ? error.message : 'Failed to delete account. Please try again.' }
  }
  revalidatePath('/ledger')
  revalidatePath('/deleted-accounts')
  redirect('/ledger', 'replace')
}
export async function restoreAccount(accountId: string): Promise<{ success?: true; error?: string }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'You must be logged in to do this.' }
  const { error } = await supabase.rpc('restore_account', { p_account_id: accountId })
  if (error) {
    console.error('Error restoring account:', error)
    return { error: 'Failed to restore account. Please try again.' }
  }
  revalidatePath('/ledger')
  revalidatePath('/deleted-accounts')
  revalidatePath(`/account/${accountId}`)
  return { success: true }
}

export async function permanentlyDeleteAccount(accountId: string): Promise<{ success?: true; error?: string }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'You must be logged in to do this.' }
  // Only a deleted account with ZERO entries can be removed for good (enforced in the database).
  const { data: paths, error } = await supabase.rpc('permanently_delete_account', {
    p_account_id: accountId,
  })
  if (error) {
    console.error('Error permanently deleting account:', error)
    return { error: error.code === 'P0001' ? error.message : 'Failed to delete the account. Please try again.' }
  }
  // Remove the picture files (their database rows are already gone).
  const files = Array.isArray(paths) ? (paths as string[]) : []
  for (let i = 0; i < files.length; i += 100) {
    const { error: rmErr } = await supabase.storage.from('account-documents').remove(files.slice(i, i + 100))
    if (rmErr) console.error('Storage cleanup failed:', rmErr)
  }
  revalidatePath('/deleted-accounts')
  revalidatePath('/ledger')
  return { success: true }
}

export async function editaccount(accountId: string, formData: FormData) {
  const supabase = await createClient()
  const folderId = formData.get('folder_id') as string
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) throw new Error('Unauthorized')
  const name = String(formData.get('name') ?? '').trim()
  if (!name) throw new Error('Account name is required')
  const { error } = await supabase.from('accounts').update({
    name,
    father_name: (formData.get('father_name') as string) || null,
    area: (formData.get('area') as string) || null,
    phone: (formData.get('phone') as string) || null,
    reference_person: (formData.get('reference_person') as string) || null,
    cnic: (formData.get('cnic') as string) || null,
    crop: (formData.get('crop') as string) || null,
    note: (formData.get('note') as string) || null,
    folder_id: folderId === 'none' ? null : folderId,
  }).eq('id', accountId).select('id').single()
  if (error) {
    console.error('Error updating account:', error)
    throw new Error('Failed to update account')
  }
  // Refresh the dashboard and redirect to the account's ledger
  revalidatePath('/ledger')
  revalidatePath(`/account/${accountId}`)
}
const SUPPORTED_BACKUP_VERSIONS = new Set([1, 2, 3, 4, 5])

const BACKUP_SECTIONS: readonly {
  key: string
  countKey: string
  allowedColumns: readonly string[]
  legacyIgnoredColumns?: readonly string[]
  optionalCount?: boolean
}[] = [
    {
      key: 'folders',
      countKey: 'folders',
      allowedColumns: ['id', 'name', 'created_at'],
    },
    {
      key: 'accounts',
      countKey: 'accounts',
      allowedColumns: [
        'id',
        'name',
        'father_name',
        'area',
        'phone',
        'reference_person',
        'cnic',
        'crop',
        'note',
        'folder_id',
        'status',
        'deleted_at',
        'created_at',
      ],
    },
    {
      key: 'entries',
      countKey: 'ledger_entries',
      allowedColumns: [
        'id', 'account_id', 'debit', 'credit', 'page_no', 'detail',
        'reference', 'entry_date', 'created_at',
        'source_table', 'source_page_id', 'source_entry_id',
      ],
      legacyIgnoredColumns: ['category_id'],
    },
    {
      key: 'dailyPages',
      countKey: 'daily_pages',
      allowedColumns: ['id', 'work_date', 'page_no', 'is_transferred', 'created_at'],
    },
    {
      key: 'dailyEntries',
      countKey: 'daily_entries',
      allowedColumns: ['id', 'page_id', 'account_id', 'detail', 'reference', 'debit', 'credit', 'created_at'],
    },
    {
      key: 'daybookPages',
      countKey: 'daybook_pages',
      allowedColumns: ['id', 'work_date', 'page_no', 'is_transferred', 'created_at'],
    },
    {
      key: 'daybookEntries',
      countKey: 'daybook_entries',
      allowedColumns: ['id', 'page_id', 'account_id', 'detail', 'reference', 'debit', 'credit', 'created_at'],
    },
    {
      key: 'accountDocuments',
      countKey: 'account_documents',
      allowedColumns: ['id', 'account_id', 'storage_path', 'file_name', 'size_bytes', 'sort_order', 'created_at'],
      optionalCount: true, // backups made before version 5 have no count for this
    },
  ]

function validateAndSanitizeBackup(
  parsed: unknown
): { error: string; sanitized?: undefined } | { error: null; sanitized: Record<string, Record<string, unknown>[]> } {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { error: 'Invalid backup file: expected a JSON object.' }
  }

  const data = parsed as Record<string, unknown>

  if (
    typeof data.version !== 'number' ||
    !Number.isInteger(data.version) ||
    !SUPPORTED_BACKUP_VERSIONS.has(data.version)
  ) {
    return { error: 'Unsupported or invalid backup version.' }
  }

  let hasNonEmptyArray = false
  const sanitized: Record<string, Record<string, unknown>[]> = {}

  for (const { key, allowedColumns, legacyIgnoredColumns } of BACKUP_SECTIONS) {
    if (data[key] === undefined) continue

    const section = data[key]
    if (!Array.isArray(section)) {
      return { error: `Invalid backup file: "${key}" must be an array.` }
    }

    if (section.length > 0) {
      hasNonEmptyArray = true
    }

    const allowedSet = new Set(allowedColumns)
    const legacySet = new Set(legacyIgnoredColumns ?? [])
    const sanitizedRows: Record<string, unknown>[] = []

    for (let i = 0; i < section.length; i++) {
      const item = section[i]
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        return { error: `Invalid backup file: "${key}[${i}]" must be an object.` }
      }
      const row = item as Record<string, unknown>
      const id = row.id
      const hasId =
        (typeof id === 'string' && id.trim().length > 0) ||
        (typeof id === 'number' && Number.isFinite(id))
      if (!hasId) {
        return { error: `Invalid backup file: "${key}[${i}]" is missing a non-empty id.` }
      }

      const cleanRow: Record<string, unknown> = {}
      for (const col of Object.keys(row)) {
        if (allowedSet.has(col)) {
          cleanRow[col] = row[col]
        } else if (!legacySet.has(col)) {
          return { error: `Invalid backup file: unexpected column "${col}" in "${key}[${i}]".` }
        }
      }
      sanitizedRows.push(cleanRow)
    }

    if (sanitizedRows.length > 0) {
      sanitized[key] = sanitizedRows
    }
  }

  if (!hasNonEmptyArray) {
    return { error: 'Backup file contains no data to restore.' }
  }

  if (data.counts !== undefined) {
    if (!data.counts || typeof data.counts !== 'object' || Array.isArray(data.counts)) {
      return { error: 'Invalid backup file: "counts" must be an object.' }
    }
    const counts = data.counts as Record<string, unknown>
    for (const { key, countKey, optionalCount } of BACKUP_SECTIONS) {
      if (optionalCount && counts[countKey] === undefined) continue
      const expectedLength = Array.isArray(data[key]) ? (data[key] as unknown[]).length : 0
      if (counts[countKey] !== expectedLength) {
        return { error: `Backup count mismatch for "${countKey}".` }
      }
    }
  }

  return { error: null, sanitized }
}

export async function setYearFilter(formData: FormData) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Unauthorized')
  // getAll retrieves an array of all checked checkboxes with the name "year"
  const years = formData.getAll('year') as string[]
  const cookieStore = await cookies()
  // If "All" is selected, or if they unchecked everything, default to 'All'
  if (years.includes('All') || years.length === 0) {
    cookieStore.set('selected_year', 'All', { path: '/', maxAge: 60 * 60 * 24 * 365 })
  } else {
    // Save as a comma-separated string (e.g., "2024,2025")
    cookieStore.set('selected_year', years.join(','), { path: '/', maxAge: 60 * 60 * 24 * 365 })
  }
  // Picking years here never turns carry-forward on, so clear any old setting
  cookieStore.set('carry_forward', '0', { path: '/', maxAge: 60 * 60 * 24 * 365 })
  revalidatePath('/', 'layout')
  redirect('/settings?success=Financial years updated successfully')
}
export async function setFiscalYearStart(formData: FormData) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Unauthorized')

  const month = Number(formData.get('startMonth'))
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    return redirect('/settings?error=Please choose a valid start month')
  }

  let saved = false
  try {
    const adminDb = createAdminClient()
    const { error } = await adminDb
      .from('app_settings')
      .upsert({ key: 'fy_start_month', value: String(month), updated_at: new Date().toISOString() })
    if (error) console.error('Error saving fiscal year start:', error)
    else saved = true
  } catch (err) {
    console.error('Error saving fiscal year start:', err)
  }
  if (!saved) {
    return redirect('/settings?error=' + encodeURIComponent('Could not save the financial year. Please try again.'))
  }

  // The meaning of a year changes with the start month, so go back to "All time"
  const cookieStore = await cookies()
  cookieStore.set('selected_year', 'All', { path: '/', maxAge: 60 * 60 * 24 * 365 })
  cookieStore.set('carry_forward', '0', { path: '/', maxAge: 60 * 60 * 24 * 365 })

  revalidatePath('/', 'layout')
  redirect('/settings?success=' + encodeURIComponent('Financial year updated. The year filter was reset to All time.'))
}

export async function createFolder(formData: FormData) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Unauthorized')
  const name = String(formData.get('name') ?? '').trim()
  if (!name) throw new Error('Folder name is required')
  const { error } = await supabase.from('folders').insert({ name })
  if (error) {
    console.error('Error creating folder:', error)
    throw new Error('Failed to create folder')
  }
  revalidatePath('/ledger')
}
export async function manageFolderAccounts(folderId: string, selectedAccountIds: string[]) {
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) throw new Error('Unauthorized')

  try {
    if (selectedAccountIds.length > 0) {
      // 1. Remove folder_id from accounts that are CURRENTLY in this folder but were UNCHECKED
      const { error: removeError } = await supabase.from('accounts')
        .update({ folder_id: null })
        .eq('folder_id', folderId)
        .is('deleted_at', null)
        // Reverted to standard PostgREST syntax for .not()
        .not('id', 'in', `(${selectedAccountIds.join(',')})`)
      if (removeError) {
        console.error('Error removing accounts from folder:', removeError)
        return { error: `Failed to update folder accounts: ${removeError.message}` }
      }

      // 2. Add this folder_id to all CHECKED accounts
      const { error: addError } = await supabase.from('accounts')
        .update({ folder_id: folderId })
        .in('id', selectedAccountIds)
      if (addError) {
        console.error('Error adding accounts to folder:', addError)
        return { error: `Failed to update folder accounts: ${addError.message}` }
      }
    } else {
      // If the array is empty (user unchecked everything), remove all accounts from this folder
      const { error: clearError } = await supabase.from('accounts')
        .update({ folder_id: null })
        .eq('folder_id', folderId)
        .is('deleted_at', null)
      if (clearError) {
        console.error('Error clearing accounts from folder:', clearError)
        return { error: `Failed to update folder accounts: ${clearError.message}` }
      }
    }
    // Refresh the UI
    revalidatePath(`/folder/${folderId}`)
    revalidatePath('/ledger')
    return { success: true }
  } catch (err) {
    console.error('Unexpected error managing folder accounts:', err)
    return { error: 'An unexpected error occurred while updating folder accounts.' }
  }
}
// --- SAFE FOLDER ACTIONS ---
export async function editFolder(folderId: string, formData: FormData) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return { error: 'You must be logged in to do this.' }
    const newName = String(formData.get('name') ?? '').trim()
    if (!newName) return { error: 'Folder name is required.' }
    const { error } = await supabase

      .from('folders')

      .update({ name: newName })

      .eq('id', folderId)
    if (error) {

      console.error('Database Error:', error)

      return { error: 'Failed to update the folder name. Please try again.' }

    }
    // Refresh both the home screen and the folder page

    revalidatePath('/ledger')

    revalidatePath(`/folder/${folderId}`)
    return { success: true }

  } catch (err) {

    console.error('Unexpected Error:', err)

    return { error: 'An unexpected error occurred.' }

  }

}
export async function deleteFolder(folderId: string) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return { error: 'You must be logged in to do this.' }

    // Detaches the accounts and deletes the folder in one transaction (migration 018)
    const { error } = await supabase.rpc('delete_folder', { p_folder_id: folderId })
    if (error) {
      console.error('Database Error:', error)
      return { error: 'Failed to delete the folder. Please try again.' }
    }
    // Refresh the home screen and redirect to it
    revalidatePath('/ledger')
    return { success: true }
  } catch (err) {
    console.error('Unexpected Error:', err)
    return { error: 'An unexpected error occurred.' }
  }
}

// DAILY WORK ACTIONS
export async function createDailyPage(formData: FormData) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Unauthorized' }
  const date = String(formData.get('date') ?? '')
  if (!isRealDate(date)) {
    return { error: 'Please choose a valid date.' }
  }

  const { data, error } = await supabase.from('daily_pages').insert({ work_date: date }).select().single()

  if (error) {
    if (error.code === '23505') {
      // Return a graceful error instead of redirecting
      return { error: 'A page for this exact date already exists.' }
    }
    return { error: 'Failed to create page.' }
  }

  redirect(`/daily/${data.id}`)
}

function parseEntryForm(formData: FormData): {
  accountId: string
  type: 'Debit' | 'Credit'
  amount: number
  detail: string | null
  reference: string | null
} {
  const accountId = String(formData.get('account_id') ?? '').trim()
  if (!accountId) {
    throw new Error('Account is required')
  }

  const type = formData.get('type')
  if (type !== 'Debit' && type !== 'Credit') {
    throw new Error('Entry type must be Debit or Credit')
  }

  const rawAmount = formData.get('amount')
  const parsedAmount = Number(rawAmount)
  if (
    rawAmount === null ||
    String(rawAmount).trim() === '' ||
    !Number.isFinite(parsedAmount) ||
    parsedAmount <= 0
  ) {
    throw new Error('Amount must be a finite number greater than 0')
  }

  const amount = Math.round(parsedAmount * 100) / 100
  if (amount <= 0) {
    throw new Error('Amount must be greater than 0')
  }

  return {
    accountId,
    type,
    amount,
    detail: (formData.get('detail') as string) || null,
    reference: (formData.get('reference') as string) || null,
  }
}

async function assertPageOpen(
  supabase: Awaited<ReturnType<typeof createClient>>,
  table: 'daily_pages' | 'daybook_pages',
  pageId: string
) {
  const { data: page, error } = await supabase
    .from(table)
    .select('is_transferred')
    .eq('id', pageId)
    .single()

  if (error || !page) {
    if (error && error.code !== 'PGRST116') {
      console.error(`Error checking ${table}:`, error)
      throw new Error(`Failed to verify page status: ${error.message}`)
    }
    throw new Error('Page not found')
  }

  if (page.is_transferred) {
    throw new Error('This page is already transferred and locked')
  }
}

async function assertEntryPageOpen(
  supabase: Awaited<ReturnType<typeof createClient>>,
  entriesTable: 'daily_entries' | 'daybook_entries',
  pageTable: 'daily_pages' | 'daybook_pages',
  entryId: string
) {
  const { data: existingEntry, error } = await supabase
    .from(entriesTable)
    .select('page_id')
    .eq('id', entryId)
    .single()

  if (error || !existingEntry) {
    if (error && error.code !== 'PGRST116') {
      console.error(`Error fetching ${entriesTable}:`, error)
      throw new Error(`Failed to fetch entry: ${error.message}`)
    }
    throw new Error('Entry not found')
  }

  await assertPageOpen(supabase, pageTable, existingEntry.page_id)
}

export async function addDailyEntry(pageId: string, formData: FormData) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Unauthorized')

  await assertPageOpen(supabase, 'daily_pages', pageId)
  const { accountId, type, amount, detail, reference } = parseEntryForm(formData)
  const isDebit = type === 'Debit'

  const { error } = await supabase.from('daily_entries').insert({
    page_id: pageId,
    account_id: accountId,
    detail,
    reference,
    debit: isDebit ? amount : 0,
    credit: isDebit ? 0 : amount
  })
  if (error) throw new Error('Failed to add entry')
  revalidatePath('/', 'layout')
}

export async function deleteDailyEntry(entryId: string, pageId: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Unauthorized')

  await assertEntryPageOpen(supabase, 'daily_entries', 'daily_pages', entryId)

  const { error } = await supabase
    .from('daily_entries')
    .delete()
    .eq('id', entryId)
    .eq('page_id', pageId)
  if (error) throw new Error('Failed to delete entry')
  revalidatePath('/', 'layout')
}

type TransferResult = { success: true; error?: undefined } | { success?: false; error: string }

async function transferEntriesToLedger(
  pageId: string,
  options: {
    pageTable: 'daily_pages' | 'daybook_pages'
  }
): Promise<TransferResult> {
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) return { error: 'Unauthorized' }

  const { error } = await supabase.rpc('transfer_page_to_ledger', {
    p_page_table: options.pageTable,
    p_page_id: pageId,
  })

  if (error) {
    console.error(`Error transferring ${options.pageTable}:`, error)
    return { error: error.message || 'Failed to transfer to ledger' }
  }

  // This single line forces Next.js to refresh all data across the whole app
  revalidatePath('/', 'layout')
  return { success: true }
}

export async function transferDailyToLedger(pageId: string): Promise<TransferResult> {
  return transferEntriesToLedger(pageId, {
    pageTable: 'daily_pages',
  })
}

export async function updateDailyEntry(entryId: string, pageId: string, formData: FormData) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Unauthorized')

  await assertEntryPageOpen(supabase, 'daily_entries', 'daily_pages', entryId)
  const { accountId, type, amount, detail, reference } = parseEntryForm(formData)
  const isDebit = type === 'Debit'

  const { error } = await supabase.from('daily_entries').update({
    account_id: accountId,
    detail,
    reference,
    debit: isDebit ? amount : 0,
    credit: isDebit ? 0 : amount
  }).eq('id', entryId)

  if (error) throw new Error('Failed to update entry')
  revalidatePath('/', 'layout')
}

async function deleteWorkPage(
  pageId: string,
  options: {
    pageTable: 'daily_pages' | 'daybook_pages'
    transferredMessage: string
    revalidateTarget: string
  }
) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return { error: 'Unauthorized' }

    const { error } = await supabase.rpc('delete_work_page', {
      p_page_table: options.pageTable,
      p_page_id: pageId,
    })

    if (error) {
      console.error('Database Error:', error)
      if (error.message?.includes('transferred')) {
        return { error: options.transferredMessage }
      }
      if (error.message?.includes('Page not found')) {
        return { error: 'Page not found' }
      }
      return { error: 'Failed to delete the page.' }
    }

    revalidatePath(options.revalidateTarget)
    return { success: true }
  } catch (err) {
    console.error('Unexpected Error:', err)
    return { error: 'An unexpected error occurred.' }
  }
}

export async function deleteDailyPage(pageId: string) {
  return deleteWorkPage(pageId, {
    pageTable: 'daily_pages',
    transferredMessage: 'Cannot delete a page that has already been transferred to the ledger.',
    revalidateTarget: '/daily',
  })
}

// --- DAY BOOK ACTIONS ---
export async function createDaybookPage(formData: FormData) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Unauthorized' }
  const date = String(formData.get('date') ?? '')
  if (!isRealDate(date)) {
    return { error: 'Please choose a valid date.' }
  }

  const { data, error } = await supabase.from('daybook_pages').insert({ work_date: date }).select().single()

  if (error) {
    if (error.code === '23505') return { error: 'A page for this exact date already exists.' }
    return { error: 'Failed to create page.' }
  }
  redirect(`/daybook/${data.id}`)
}

export async function addDaybookEntry(pageId: string, formData: FormData) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Unauthorized')

  await assertPageOpen(supabase, 'daybook_pages', pageId)
  const { accountId, type, amount, detail, reference } = parseEntryForm(formData)
  const isDebit = type === 'Debit'

  const { error } = await supabase.from('daybook_entries').insert({
    page_id: pageId,
    account_id: accountId,
    detail,
    reference,
    debit: isDebit ? amount : 0,
    credit: isDebit ? 0 : amount
  })
  if (error) throw new Error('Failed to add entry')
  revalidatePath('/', 'layout')
}

export async function updateDaybookEntry(entryId: string, pageId: string, formData: FormData) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Unauthorized')

  await assertEntryPageOpen(supabase, 'daybook_entries', 'daybook_pages', entryId)
  const { accountId, type, amount, detail, reference } = parseEntryForm(formData)
  const isDebit = type === 'Debit'

  const { error } = await supabase.from('daybook_entries').update({
    account_id: accountId,
    detail,
    reference,
    debit: isDebit ? amount : 0,
    credit: isDebit ? 0 : amount
  }).eq('id', entryId)

  if (error) throw new Error('Failed to update entry')
  revalidatePath('/', 'layout')
}

export async function deleteDaybookEntry(entryId: string, pageId: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Unauthorized')

  await assertEntryPageOpen(supabase, 'daybook_entries', 'daybook_pages', entryId)

  const { error } = await supabase
    .from('daybook_entries')
    .delete()
    .eq('id', entryId)
    .eq('page_id', pageId)
  if (error) throw new Error('Failed to delete entry')
  revalidatePath('/', 'layout')
}

export async function deleteDaybookPage(pageId: string) {
  return deleteWorkPage(pageId, {
    pageTable: 'daybook_pages',
    transferredMessage: 'Cannot delete a transferred page.',
    revalidateTarget: '/daybook',
  })
}

export async function transferDaybookToLedger(pageId: string): Promise<TransferResult> {
  return transferEntriesToLedger(pageId, {
    pageTable: 'daybook_pages',
  })
}

export async function applyYearFilter(years: string[], carry: boolean = false) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Unauthorized')
  const clean = years.filter((y) => /^\d{4}$/.test(y))
  const cookieStore = await cookies()
  cookieStore.set('selected_year', clean.length === 0 ? 'All' : clean.join(','), { path: '/', maxAge: 60 * 60 * 24 * 365 })
  // Opening-balance carry-forward only applies to specific years
  cookieStore.set('carry_forward', carry && clean.length > 0 ? '1' : '0', { path: '/', maxAge: 60 * 60 * 24 * 365 })
  revalidatePath('/', 'layout')
}

export async function getYearOptions(): Promise<string[]> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Unauthorized')
  // Oldest date across transferred ledger entries AND pending Entry Book / Day Book pages
  const [ledgerRes, dailyRes, daybookRes] = await Promise.all([
    supabase.from('ledger_entries').select('entry_date').order('entry_date', { ascending: true }).limit(1),
    supabase.from('daily_pages').select('work_date').order('work_date', { ascending: true }).limit(1),
    supabase.from('daybook_pages').select('work_date').order('work_date', { ascending: true }).limit(1),
  ])
  // Years are financial years (named by the year they start in)
  const startMonth = await getFiscalStartMonth(supabase)
  const todayStr = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Karachi' })
  const currentYear = fiscalYearOf(todayStr, startMonth)
  const candidateYears = [
    ledgerRes.data?.[0]?.entry_date,
    dailyRes.data?.[0]?.work_date,
    daybookRes.data?.[0]?.work_date,
  ]
    .filter(Boolean)
    .map((v) => fiscalYearOf(String(v), startMonth))
    .filter((y) => !Number.isNaN(y))
  const earliest = candidateYears.length ? Math.min(...candidateYears) : NaN
  const start = Number.isNaN(earliest) ? currentYear - 1 : Math.min(earliest, currentYear - 1)
  const end = currentYear + 1
  return Array.from({ length: end - start + 1 }, (_, i) => String(end - i))
}

// ---------------------------------------------------------------------------
// Browser-driven restore. The browser sends only tiny requests here; the big
// files (backup JSON, pictures) travel straight to Supabase Storage, so the
// Netlify 6 MB request limit never applies.
// ---------------------------------------------------------------------------
const RESTORE_STAGING_BUCKET = 'restore-staging'
const RESTORE_PICTURE_BUCKET = 'account-documents'
const RESTORE_PICTURE_PATH_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$/i

type RestoreFail = { ok: false; error: string }
const RESTORE_LOCKED = 'Restore is locked. Open /admin, unlock with the admin passphrase, then try the restore again.'

async function restoreRequireUser() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  return { supabase, user }
}

function restoreCleanPaths(paths: unknown, max: number): string[] | null {
  if (!Array.isArray(paths) || paths.length > max) return null
  if (!paths.every((p) => typeof p === 'string' && RESTORE_PICTURE_PATH_RE.test(p))) return null
  return paths as string[]
}

// 1. A one-time upload slot for the backup's data.json (private bucket).
export async function prepareRestoreUpload(): Promise<{ ok: true; path: string; token: string } | RestoreFail> {
  const { user } = await restoreRequireUser()
  if (!user) return { ok: false, error: 'Unauthorized' }
  if (!(await getAdminUser())) return { ok: false, error: RESTORE_LOCKED }
  try {
    const admin = createAdminClient()
    const { data: bucket } = await admin.storage.getBucket(RESTORE_STAGING_BUCKET)
    if (!bucket) {
      const { error } = await admin.storage.createBucket(RESTORE_STAGING_BUCKET, {
        public: false,
        fileSizeLimit: 45 * 1024 * 1024,
      })
      if (error && !/already exists/i.test(error.message)) {
        return { ok: false, error: `Could not prepare restore storage: ${error.message}` }
      }
    }
    // Remove leftovers of an earlier failed attempt.
    const folder = `restore/${user.id}`
    const { data: old } = await admin.storage.from(RESTORE_STAGING_BUCKET).list(folder, { limit: 100 })
    if (old && old.length > 0) {
      await admin.storage.from(RESTORE_STAGING_BUCKET).remove(old.map((f) => `${folder}/${f.name}`))
    }
    const path = `${folder}/${crypto.randomUUID()}.json`
    const { data, error } = await admin.storage.from(RESTORE_STAGING_BUCKET).createSignedUploadUrl(path)
    if (error || !data) return { ok: false, error: `Could not create upload slot: ${error?.message ?? 'unknown error'}` }
    return { ok: true, path, token: data.token }
  } catch (err) {
    console.error('prepareRestoreUpload failed:', err)
    return { ok: false, error: 'Could not prepare the restore.' }
  }
}

// 2. Which of these pictures are NOT in storage yet?
export async function listMissingPictures(paths: string[]): Promise<{ ok: true; missing: string[] } | RestoreFail> {
  const { user } = await restoreRequireUser()
  if (!user) return { ok: false, error: 'Unauthorized' }
  const clean = restoreCleanPaths(paths, 200)
  if (!clean) return { ok: false, error: 'A picture path is not in the expected format.' }
  try {
    const admin = createAdminClient()
    const byFolder = new Map<string, string[]>()
    for (const p of clean) {
      const folder = p.split('/')[0]
      byFolder.set(folder, [...(byFolder.get(folder) ?? []), p])
    }
    const missing: string[] = []
    for (const [folder, list] of byFolder) {
      const { data, error } = await admin.storage.from(RESTORE_PICTURE_BUCKET).list(folder, { limit: 1000 })
      if (error) return { ok: false, error: `Could not check pictures: ${error.message}` }
      const existing = new Set((data ?? []).map((f) => `${folder}/${f.name}`))
      for (const p of list) if (!existing.has(p)) missing.push(p)
    }
    return { ok: true, missing }
  } catch (err) {
    console.error('listMissingPictures failed:', err)
    return { ok: false, error: 'Could not check pictures.' }
  }
}

// 3. One-time signed upload links, so the browser can put pictures straight
//    into storage (this skips the per-account storage rules, which would
//    otherwise block a restore once an account already has its picture rows).
export async function createPictureUploadTargets(
  paths: string[]
): Promise<{ ok: true; targets: { path: string; token: string }[] } | RestoreFail> {
  const { user } = await restoreRequireUser()
  if (!user) return { ok: false, error: 'Unauthorized' }
  const clean = restoreCleanPaths(paths, 50)
  if (!clean) return { ok: false, error: 'A picture path is not in the expected format.' }
  try {
    const admin = createAdminClient()
    const targets: { path: string; token: string }[] = []
    for (const path of clean) {
      const { data, error } = await admin.storage.from(RESTORE_PICTURE_BUCKET).createSignedUploadUrl(path)
      if (error || !data) return { ok: false, error: `Could not create upload link: ${error?.message ?? 'unknown error'}` }
      targets.push({ path, token: data.token })
    }
    return { ok: true, targets }
  } catch (err) {
    console.error('createPictureUploadTargets failed:', err)
    return { ok: false, error: 'Could not create picture upload links.' }
  }
}

// 4. The restore itself: reads the staged data.json from storage, validates it
//    with the same validator as the old restore, then runs restore_backup.
export async function runStagedRestore(
  stagedPath: string,
  mode: 'merge' | 'replace'
): Promise<{ ok: true } | RestoreFail> {
  const { supabase, user } = await restoreRequireUser()
  if (!user) return { ok: false, error: 'Unauthorized' }
  if (!(await getAdminUser())) return { ok: false, error: RESTORE_LOCKED }
  if (mode !== 'merge' && mode !== 'replace') return { ok: false, error: 'Invalid restore mode.' }
  const pathOk = new RegExp(`^restore/${user.id}/[0-9a-f-]{36}\\.json$`, 'i').test(String(stagedPath))
  if (!pathOk) return { ok: false, error: 'Invalid staged file.' }

  const admin = createAdminClient()
  try {
    const { data: blob, error: dlErr } = await admin.storage.from(RESTORE_STAGING_BUCKET).download(stagedPath)
    if (dlErr || !blob) return { ok: false, error: 'The uploaded backup file could not be read back.' }

    let parsed: unknown
    try {
      parsed = JSON.parse(await blob.text())
    } catch {
      return { ok: false, error: 'The backup data is not valid JSON.' }
    }
    const validation = validateAndSanitizeBackup(parsed)
    if (validation.error !== null) return { ok: false, error: validation.error }

    // Replace mode: remember existing picture files so leftovers can be cleaned up.
    const oldPaths: string[] = []
    if (mode === 'replace') {
      for (let from = 0; ; from += 1000) {
        const { data: docRows } = await supabase
          .from('account_documents')
          .select('storage_path')
          .order('id', { ascending: true })
          .range(from, from + 999)
        if (!docRows || docRows.length === 0) break
        oldPaths.push(...docRows.map((r) => r.storage_path))
        if (docRows.length < 1000) break
      }
    }

    const { error } = await admin.rpc('restore_backup', { p_backup: validation.sanitized, p_mode: mode })
    if (error) {
      console.error('Restore backup RPC failed:', error)
      return { ok: false, error: `The database restore failed and was rolled back: ${error.message}` }
    }

    if (mode === 'replace' && oldPaths.length > 0) {
      try {
        const keep = new Set((validation.sanitized.accountDocuments ?? []).map((r) => String(r.storage_path)))
        const orphans = oldPaths.filter((p) => !keep.has(p))
        for (let i = 0; i < orphans.length; i += 100) {
          await supabase.storage.from(RESTORE_PICTURE_BUCKET).remove(orphans.slice(i, i + 100))
        }
      } catch (cleanupErr) {
        console.error('Picture cleanup after restore failed:', cleanupErr)
      }
    }

    revalidatePath('/', 'layout')
    return { ok: true }
  } catch (err) {
    console.error('runStagedRestore failed:', err)
    return { ok: false, error: 'The restore failed unexpectedly.' }
  } finally {
    // The staged file holds personal data: always delete it.
    await admin.storage.from(RESTORE_STAGING_BUCKET).remove([stagedPath]).catch(() => undefined)
  }
}

// 5. App settings (restore_backup does not cover them). Only known keys.
export async function restoreAppSettings(
  settings: { key: string; value: string }[]
): Promise<{ ok: true; applied: number } | RestoreFail> {
  const { user } = await restoreRequireUser()
  if (!user) return { ok: false, error: 'Unauthorized' }
  if (!Array.isArray(settings)) return { ok: false, error: 'Invalid settings.' }
  const allowed = settings.filter(
    (s) => s && s.key === 'fy_start_month' && /^(1[0-2]|[1-9])$/.test(String(s.value))
  )
  if (allowed.length === 0) return { ok: true, applied: 0 }
  const admin = createAdminClient()
  const { error } = await admin.from('app_settings').upsert(
    allowed.map((s) => ({ key: s.key, value: String(s.value), updated_at: new Date().toISOString() }))
  )
  if (error) return { ok: false, error: `Could not restore settings: ${error.message}` }
  revalidatePath('/', 'layout')
  return { ok: true, applied: allowed.length }
}

// 6. After the restore: are the picture files really in storage, with the
//    recorded sizes?
export async function checkPicturesInStorage(
  items: { path: string; size: number | null }[]
): Promise<{ ok: true; missing: string[]; sizeMismatch: string[] } | RestoreFail> {
  const { user } = await restoreRequireUser()
  if (!user) return { ok: false, error: 'Unauthorized' }
  if (!Array.isArray(items) || items.length > 300) return { ok: false, error: 'Too many items.' }
  const paths = restoreCleanPaths(items.map((i) => i?.path), 300)
  if (!paths) return { ok: false, error: 'A picture path is not in the expected format.' }
  try {
    const admin = createAdminClient()
    const folders = new Set(paths.map((p) => p.split('/')[0]))
    const sizeByPath = new Map<string, number | undefined>()
    for (const folder of folders) {
      const { data, error } = await admin.storage.from(RESTORE_PICTURE_BUCKET).list(folder, { limit: 1000 })
      if (error) return { ok: false, error: `Could not check pictures: ${error.message}` }
      for (const f of data ?? []) {
        sizeByPath.set(`${folder}/${f.name}`, (f.metadata as { size?: number } | null)?.size)
      }
    }
    const missing: string[] = []
    const sizeMismatch: string[] = []
    for (const item of items) {
      if (!sizeByPath.has(item.path)) missing.push(item.path)
      else if (item.size != null && sizeByPath.get(item.path) !== item.size) sizeMismatch.push(item.path)
    }
    return { ok: true, missing, sizeMismatch }
  } catch (err) {
    console.error('checkPicturesInStorage failed:', err)
    return { ok: false, error: 'Could not check pictures.' }
  }
}
