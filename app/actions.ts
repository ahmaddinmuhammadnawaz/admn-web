'use server'
import { createClient } from '@/utils/supabase/server'
import { createAdminClient } from '@/utils/supabase/admin'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { cookies } from 'next/headers'
import { fiscalYearOf, getFiscalStartMonth } from '@/utils/fiscal'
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
  currentStatus: string
): Promise<{ error?: string }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Unauthorized' }
  const newStatus = currentStatus === 'Active' ? 'Closed' : 'Active'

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
    return redirect('/settings?error=Passwords do not match')
  }
  // Verify the old password is correct
  const { error: signInError } = await supabase.auth.signInWithPassword({
    email: user.email!,
    password: oldPassword,
  })
  if (signInError) {
    return redirect('/settings?error=Old password is incorrect')
  }
  // Set the new password
  const { error: updateError } = await supabase.auth.updateUser({
    password: newPassword,
  })
  if (updateError) {
    return redirect(`/settings?error=${encodeURIComponent(updateError.message)}`)
  }
  return redirect('/settings?success=Password updated successfully')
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
  const name = formData.get('name') as string
  if (!name || !name.trim()) throw new Error('Account name is required')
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
export async function exportData() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Unauthorized')

  const PAGE = 1000

  async function fetchAll(table: string) {
    const rows: Record<string, unknown>[] = []
    const seenIds = new Set<string>()
    let from = 0

    while (true) {
      const { data, error } = await supabase
        .from(table)
        .select('*')
        .order('id', { ascending: true })
        .range(from, from + PAGE - 1)

      if (error) throw new Error(`Export failed on ${table}: ${error.message}`)
      if (!data || data.length === 0) break

      for (const row of data) {
        const id = row.id != null ? String(row.id) : null
        if (id && seenIds.has(id)) continue
        if (id) seenIds.add(id)
        rows.push(row)
      }

      if (data.length < PAGE) break
      from += PAGE
    }

    return rows
  }

  const [folders, accounts, entries, dailyPages, dailyEntries, daybookPages, daybookEntries, accountDocuments] =
    await Promise.all([
      fetchAll('folders'),
      fetchAll('accounts'),
      fetchAll('ledger_entries'),
      fetchAll('daily_pages'),
      fetchAll('daily_entries'),
      fetchAll('daybook_pages'),
      fetchAll('daybook_entries'),
      fetchAll('account_documents'),
    ])

  return JSON.stringify({
    version: 5,
    timestamp: new Date().toISOString(),
    counts: {
      folders: folders.length,
      accounts: accounts.length,
      ledger_entries: entries.length,
      daily_pages: dailyPages.length,
      daily_entries: dailyEntries.length,
      daybook_pages: daybookPages.length,
      daybook_entries: daybookEntries.length,
      account_documents: accountDocuments.length,
    },
    folders,
    accounts,
    entries,
    dailyPages,
    dailyEntries,
    daybookPages,
    daybookEntries,
    accountDocuments,
  })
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

export async function importData(formData: FormData) {
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) redirect('/settings?error=Unauthorized')

  const errorMessage = await (async (): Promise<string | null> => {
    try {
      const file = formData.get('backupFile') as File | null
      const rawMode = formData.get('importMode')
      const importMode = rawMode === 'replace' ? 'replace' : rawMode === 'merge' ? 'merge' : null
      if (!file) return 'No file uploaded'
      if (!importMode) return 'Invalid import mode'

      const fileContent = await file.text()
      const parsedData: unknown = JSON.parse(fileContent)

      const validation = validateAndSanitizeBackup(parsedData)
      if (validation.error !== null) return validation.error

      // In replace mode, remember which picture files exist now so that files the
      // backup does not know about can be cleaned up after a successful restore.
      const oldPaths: string[] = []
      if (importMode === 'replace') {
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

      const adminDb = createAdminClient()
      const { error } = await adminDb.rpc('restore_backup', {
        p_backup: validation.sanitized,
        p_mode: importMode,
      })
      if (error) {
        console.error('Restore backup RPC failed:', error)
        return 'Failed to restore backup. Please check the backup file and try again.'
      }

      if (importMode === 'replace' && oldPaths.length > 0) {
        try {
          const keep = new Set(
            (validation.sanitized.accountDocuments ?? []).map((r) => String(r.storage_path))
          )
          const orphans = oldPaths.filter((p) => !keep.has(p))
          for (let i = 0; i < orphans.length; i += 100) {
            await supabase.storage.from('account-documents').remove(orphans.slice(i, i + 100))
          }
        } catch (cleanupErr) {
          console.error('Picture cleanup after restore failed:', cleanupErr)
        }
      }

      return null
    } catch (error) {
      console.error("Import error:", error)
      return 'Invalid backup file or import failed'
    }
  })()

  if (errorMessage) {
    redirect(`/settings?error=${encodeURIComponent(errorMessage)}`)
  }

  revalidatePath('/', 'layout')
  redirect('/settings?success=Data+restored+successfully')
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

  try {
    const adminDb = createAdminClient()
    const { error } = await adminDb
      .from('app_settings')
      .upsert({ key: 'fy_start_month', value: String(month), updated_at: new Date().toISOString() })
    if (error) {
      console.error('Error saving fiscal year start:', error)
      return redirect('/settings?error=' + encodeURIComponent('Could not save the financial year. Please try again.'))
    }
  } catch (err) {
    console.error('Error saving fiscal year start:', err)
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
  const { error } = await supabase.from('folders').insert({
    name: formData.get('name') as string,
  })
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
    const newName = formData.get('name') as string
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

    // explicitly detach all accounts so they return to the home screen
    const { error: detachError } = await supabase
      .from('accounts')
      .update({ folder_id: null })
      .eq('folder_id', folderId)

    if (detachError) {
      console.error('Database Error:', detachError)
      return { error: 'Could not detach accounts, folder was not deleted' }
    }

    const { error } = await supabase
      .from('folders')
      .delete()
      .eq('id', folderId)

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
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) {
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
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) {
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
