import { createClient } from '@/utils/supabase/client'
import { StoredZipWriter, verifyZipContents } from './zip'
import type { BackupSink } from './sink'
import { buildReadme } from './readme'

// Runs entirely in the browser. Data and pictures come straight from Supabase
// with the logged-in user's session, so nothing passes through Netlify and the
// 6 MB function limit never applies.

const BUCKET = 'account-documents'
const PAGE = 1000
const PICTURE_WORKERS = 4
const FORMAT_VERSION = 1

type Row = Record<string, unknown>
type Supa = ReturnType<typeof createClient>

// `key` is the property name used in data.json (same as the app's existing
// backup format, version 5, so the old restore keeps working).
const TABLES = [
  { table: 'folders', key: 'folders' },
  { table: 'accounts', key: 'accounts' },
  { table: 'ledger_entries', key: 'entries' },
  { table: 'daily_pages', key: 'dailyPages' },
  { table: 'daily_entries', key: 'dailyEntries' },
  { table: 'daybook_pages', key: 'daybookPages' },
  { table: 'daybook_entries', key: 'daybookEntries' },
  { table: 'account_documents', key: 'accountDocuments' },
] as const

export type BackupProgress = { phase: string; done: number; total: number; message: string }

export type BackupReport = {
  ok: boolean
  createdAt: string
  fileName: string
  sizeBytes: number
  /** The finished zip (already saved if the browser allowed saving to disk). */
  file: File
  lines: string[]
  problems: string[]
  warnings: string[]
}

const enc = new TextEncoder()
const bytes = (s: string) => enc.encode(s)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export async function sha256Hex(data: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', data as BufferSource)
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

function csvCell(v: unknown): string {
  if (v === null || v === undefined) return ''
  const s = typeof v === 'object' ? JSON.stringify(v) : String(v)
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

function toCsv(rows: Row[], preferredColumns: string[] = []): string {
  const cols: string[] = [...preferredColumns]
  const seen = new Set(cols)
  for (const r of rows) {
    for (const k of Object.keys(r)) {
      if (!seen.has(k)) {
        seen.add(k)
        cols.push(k)
      }
    }
  }
  const lines = [cols.map(csvCell).join(',')]
  for (const r of rows) lines.push(cols.map((c) => csvCell(r[c])).join(','))
  return '\uFEFF' + lines.join('\r\n') + '\r\n' // BOM so Excel reads UTF-8 correctly
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException('Backup cancelled', 'AbortError')
}

type ErrorLike = { message?: string; details?: string; hint?: string; code?: string } | null

function describeError(err: ErrorLike, status?: number): string {
  const parts = [
    err?.message,
    err?.details,
    err?.hint,
    err?.code ? `code ${err.code}` : '',
    status ? `HTTP ${status}` : '',
  ].filter(Boolean)
  return parts.length ? parts.join(' · ') : 'no details returned'
}

export async function countRows(supabase: Supa, table: string): Promise<number> {
  // A normal request (not HEAD) so that failures come back with a readable message.
  const res = await supabase.from(table).select('id', { count: 'exact' }).limit(1)
  if (res.error || res.count === null) {
    const { data, error } = await supabase.auth.getUser()
    const login = data.user ? 'login OK' : `login problem: ${error?.message ?? 'no user'}`
    throw new Error(`Could not count ${table}: ${describeError(res.error, res.status)} (${login})`)
  }
  return res.count
}

export async function fetchAll(supabase: Supa, table: string, idColumn = 'id'): Promise<Row[]> {
  const rows: Row[] = []
  const seen = new Set<string>()
  for (let from = 0; ; from += PAGE) {
    let data: Row[] | null = null
    let lastError = ''
    for (let attempt = 0; attempt < 3 && !data; attempt++) {
      const res = await supabase
        .from(table)
        .select('*')
        .order(idColumn, { ascending: true })
        .range(from, from + PAGE - 1)
      if (res.error) {
        lastError = describeError(res.error, res.status)
        await sleep(400 * (attempt + 1))
      } else {
        data = (res.data ?? []) as Row[]
      }
    }
    if (!data) throw new Error(`Could not read ${table}: ${lastError}`)
    for (const row of data) {
      const id = row[idColumn] != null ? String(row[idColumn]) : null
      if (id) {
        if (seen.has(id)) continue
        seen.add(id)
      }
      rows.push(row)
    }
    if (data.length < PAGE) break
  }
  return rows
}

async function downloadPicture(supabase: Supa, path: string): Promise<Uint8Array> {
  let lastError = 'unknown error'
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data, error } = await supabase.storage.from(BUCKET).download(path)
    if (!error && data) return new Uint8Array(await data.arrayBuffer())
    lastError = error?.message ?? lastError
    await sleep(500 * (attempt + 1))
  }
  throw new Error(lastError)
}

const minor = (v: unknown) => Math.round(Number(v ?? 0) * 100) || 0
const money = (m: number) => (m / 100).toFixed(2)

export async function runBackup(
  sink: BackupSink,
  opts: { onProgress?: (p: BackupProgress) => void; signal?: AbortSignal } = {}
): Promise<BackupReport> {
  const { onProgress, signal } = opts
  const progress = (phase: string, done: number, total: number, message: string) =>
    onProgress?.({ phase, done, total, message })

  const supabase = createClient()
  // Check the login without blaming "logged out" for every kind of failure:
  // the session stored in this browser is checked first (no network needed).
  const {
    data: { session },
  } = await supabase.auth.getSession()
  if (!session) {
    const { data, error } = await supabase.auth.getUser()
    if (error || !data.user) {
      throw new Error(
        `Could not confirm your login (${error?.message ?? 'no login found in this browser'}). ` +
          'Log out, log in again, and retry.'
      )
    }
  }

  const createdAt = new Date().toISOString()
  const problems: string[] = []
  const warnings: string[] = []
  const lines: string[] = []

  // 1. Count everything first, so we can prove we read everything -------------
  progress('count', 0, 1, 'Counting records…')
  const countsBefore: Record<string, number> = {}
  for (const t of TABLES) countsBefore[t.table] = await countRows(supabase, t.table)
  throwIfAborted(signal)

  // 2. Read all rows -----------------------------------------------------------
  const data: Record<string, Row[]> = {}
  for (let i = 0; i < TABLES.length; i++) {
    const t = TABLES[i]
    progress('read', i, TABLES.length, `Reading ${t.table}…`)
    data[t.table] = await fetchAll(supabase, t.table)
    throwIfAborted(signal)
  }
  let settings: Row[] = []
  try {
    settings = await fetchAll(supabase, 'app_settings', 'key')
  } catch (e) {
    problems.push(`App settings could not be read: ${e instanceof Error ? e.message : String(e)}`)
  }

  // 3. Start the zip; pictures first (they are the bulk) ---------------------
  const writer = new StoredZipWriter(sink)
  type FileRecord = { name: string; size: number; sha256: string; crc32: number }
  const files: FileRecord[] = []
  // The zip is written one file at a time, even though pictures download in parallel.
  let chain: Promise<unknown> = Promise.resolve()
  const addFile = (name: string, content: Uint8Array): Promise<FileRecord> => {
    const run = chain.then(async () => {
      const sha256 = await sha256Hex(content)
      const info = await writer.addFile(name, content)
      const rec: FileRecord = { name, size: info.size, sha256, crc32: info.crc }
      files.push(rec)
      return rec
    })
    chain = run.catch(() => undefined)
    return run
  }

  const accountName = new Map(data.accounts.map((a) => [String(a.id), String(a.name ?? '')]))
  const docs = data.account_documents
  const pictureIndex: Row[] = []
  const missing: string[] = []
  const sizeMismatch: string[] = []
  let saved = 0
  let next = 0
  let finished = 0

  const worker = async () => {
    for (;;) {
      throwIfAborted(signal)
      const i = next++
      if (i >= docs.length) return
      const doc = docs[i]
      const path = String(doc.storage_path ?? '')
      try {
        if (!path || path.includes('..') || path.startsWith('/')) throw new Error('invalid storage path')
        const content = await downloadPicture(supabase, path)
        const recorded = doc.size_bytes == null ? null : Number(doc.size_bytes)
        if (recorded !== null && recorded !== content.length) {
          sizeMismatch.push(`${path} (recorded ${recorded} bytes, downloaded ${content.length})`)
        }
        const rec = await addFile(`pictures/${path}`, content)
        pictureIndex.push({
          storage_path: path,
          account_id: doc.account_id,
          account_name: accountName.get(String(doc.account_id)) ?? '',
          file_name: doc.file_name,
          size_bytes: content.length,
          sha256: rec.sha256,
        })
        saved++
      } catch (e) {
        missing.push(`${path || '(no path)'}: ${e instanceof Error ? e.message : String(e)}`)
      }
      finished++
      progress('pictures', finished, docs.length, `Saving pictures… ${finished} of ${docs.length}`)
    }
  }
  progress('pictures', 0, docs.length, docs.length ? 'Saving pictures…' : 'No pictures to save')
  await Promise.all(Array.from({ length: Math.min(PICTURE_WORKERS, docs.length) }, worker))
  await chain
  throwIfAborted(signal)

  if (missing.length) problems.push(`${missing.length} picture(s) could not be saved: ${missing.slice(0, 5).join('; ')}`)
  if (sizeMismatch.length) problems.push(`${sizeMismatch.length} picture(s) have a different size than recorded: ${sizeMismatch.slice(0, 3).join('; ')}`)

  // 4. Data files ---------------------------------------------------------------
  progress('write', 0, 1, 'Writing data files…')
  const counts = {
    folders: data.folders.length,
    accounts: data.accounts.length,
    ledger_entries: data.ledger_entries.length,
    daily_pages: data.daily_pages.length,
    daily_entries: data.daily_entries.length,
    daybook_pages: data.daybook_pages.length,
    daybook_entries: data.daybook_entries.length,
    account_documents: data.account_documents.length,
  }

  // Same shape and key order as the app's existing export (version 5).
  const dataJson = {
    version: 5,
    timestamp: createdAt,
    counts,
    folders: data.folders,
    accounts: data.accounts,
    entries: data.ledger_entries,
    dailyPages: data.daily_pages,
    dailyEntries: data.daily_entries,
    daybookPages: data.daybook_pages,
    daybookEntries: data.daybook_entries,
    accountDocuments: data.account_documents,
  }
  await addFile('data.json', bytes(JSON.stringify(dataJson)))
  await addFile('app_settings.json', bytes(JSON.stringify(settings, null, 2)))
  for (const t of TABLES) {
    await addFile(`csv/${t.table}.csv`, bytes(toCsv(data[t.table])))
  }
  await addFile('csv/app_settings.csv', bytes(toCsv(settings)))
  await addFile(
    'pictures/INDEX.csv',
    bytes(toCsv(pictureIndex, ['storage_path', 'account_id', 'account_name', 'file_name', 'size_bytes', 'sha256']))
  )
  await addFile('README.md', bytes(buildReadme({ createdAt, counts, pictureCount: saved })))

  // 5. Totals per account, recorded for later checking -------------------------
  const perAccount: Record<string, { entries: number; debit: string; credit: string }> = {}
  const acc = new Map<string, { entries: number; debit: number; credit: number }>()
  let allDebit = 0
  let allCredit = 0
  for (const e of data.ledger_entries) {
    const id = String(e.account_id)
    const a = acc.get(id) ?? { entries: 0, debit: 0, credit: 0 }
    a.entries++
    a.debit += minor(e.debit)
    a.credit += minor(e.credit)
    acc.set(id, a)
    allDebit += minor(e.debit)
    allCredit += minor(e.credit)
  }
  for (const [id, a] of acc) perAccount[id] = { entries: a.entries, debit: money(a.debit), credit: money(a.credit) }

  // 6. Did the data change while we were reading? -----------------------------
  const countsAfter: Record<string, number> = {}
  for (const t of TABLES) countsAfter[t.table] = await countRows(supabase, t.table)
  const tableChecks: Record<string, { before: number; read: number; after: number }> = {}
  for (const t of TABLES) {
    const before = countsBefore[t.table]
    const read = data[t.table].length
    const after = countsAfter[t.table]
    tableChecks[t.table] = { before, read, after }
    if (read !== before) problems.push(`${t.table}: counted ${before} rows but read ${read}.`)
    else if (after !== before) warnings.push(`${t.table} changed during the backup (${before} → ${after} rows). Run the backup again for a clean copy.`)
  }

  // 7. Manifest (last file) -----------------------------------------------------
  const manifest = {
    format: 'admn-backup',
    formatVersion: FORMAT_VERSION,
    createdAt,
    status: problems.length === 0 ? 'complete' : 'incomplete',
    problems,
    warnings,
    tables: tableChecks,
    totals: { ledger: { debit: money(allDebit), credit: money(allCredit), entries: data.ledger_entries.length }, perAccount },
    pictures: { expected: docs.length, saved, missing, sizeMismatch },
    files,
  }
  const manifestBytes = bytes(JSON.stringify(manifest, null, 2))
  const manifestInfo = await writer.addFile('manifest.json', manifestBytes)
  await writer.finish()
  const file = await sink.close()

  // 8. Re-open the saved file and check every byte ------------------------------
  progress('verify', 0, writer.entries.length, 'Checking the saved file…')
  if (file.size !== writer.bytesWritten) {
    problems.push(`Saved file is ${file.size} bytes but ${writer.bytesWritten} were written.`)
  }
  const expected = [
    ...files.map((f) => ({ name: f.name, size: f.size, crc: f.crc32 })),
    { name: 'manifest.json', size: manifestInfo.size, crc: manifestInfo.crc },
  ]
  const shaByName = new Map(files.map((f) => [f.name, f.sha256]))
  const verifyProblems = await verifyZipContents(
    file,
    expected,
    async (name, content) => {
      const want = shaByName.get(name)
      if (!want) return null
      return (await sha256Hex(content)) === want ? null : `Fingerprint mismatch in saved file: ${name}`
    },
    (done, total) => progress('verify', done, total, `Checking the saved file… ${done} of ${total}`)
  )
  problems.push(...verifyProblems)

  // 9. Human-readable summary ---------------------------------------------------
  for (const t of TABLES) {
    const c = tableChecks[t.table]
    lines.push(`${t.table}: ${c.read} rows${c.read === c.before && c.after === c.before ? ' ✓' : ' ⚠'}`)
  }
  lines.push(`Pictures: ${saved} of ${docs.length} saved${saved === docs.length ? ' ✓' : ' ⚠'}`)
  lines.push(`Ledger totals: debit ${money(allDebit)}, credit ${money(allCredit)}`)
  lines.push(
    verifyProblems.length === 0
      ? `Saved file re-opened and all ${expected.length} files verified ✓`
      : 'Saved file did NOT pass the final check ⚠'
  )

  return {
    ok: problems.length === 0,
    createdAt,
    fileName: sink.fileName,
    sizeBytes: file.size,
    file,
    lines,
    problems,
    warnings,
  }
}

export { createBackupSink, deliverFile } from './sink'
