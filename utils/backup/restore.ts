import { createClient } from '@/utils/supabase/client'
import { crc32, readCentralDirectory, readEntryData, verifyZipContents, type ZipEntryInfo } from './zip'
import { countRows, fetchAll, sha256Hex, type BackupProgress } from './export'
import {
  prepareRestoreUpload,
  listMissingPictures,
  createPictureUploadTargets,
  runStagedRestore,
  restoreAppSettings,
  checkPicturesInStorage,
} from '@/app/actions'

// Restore runs in the browser and talks to the server only with tiny requests.
// Big files (data.json, pictures) go straight to Supabase Storage.
//
// Order matters:
//   1. pictures first   (a leftover file is harmless; a row pointing at a
//                        missing file is not)
//   2. database second  (one all-or-nothing restore_backup call)
//   3. settings, then a full read-back check of everything

const PICTURE_BUCKET = 'account-documents'
const STAGING_BUCKET = 'restore-staging'

type Row = Record<string, unknown>
export type RestoreMode = 'merge' | 'replace'
type Progress = (p: BackupProgress) => void

type Compare = 'account_id' | 'debit' | 'credit' | 'entry_date' | 'storage_path'
const SECTIONS: { key: string; table: string; compare: Compare[] }[] = [
  { key: 'folders', table: 'folders', compare: [] },
  { key: 'accounts', table: 'accounts', compare: [] },
  { key: 'entries', table: 'ledger_entries', compare: ['account_id', 'debit', 'credit', 'entry_date'] },
  { key: 'dailyPages', table: 'daily_pages', compare: [] },
  { key: 'dailyEntries', table: 'daily_entries', compare: ['account_id', 'debit', 'credit'] },
  { key: 'daybookPages', table: 'daybook_pages', compare: [] },
  { key: 'daybookEntries', table: 'daybook_entries', compare: ['account_id', 'debit', 'credit'] },
  { key: 'accountDocuments', table: 'account_documents', compare: ['account_id', 'storage_path'] },
]

type Manifest = {
  format?: string
  createdAt?: string
  status?: string
  problems?: string[]
  tables?: Record<string, { before: number; read: number; after: number }>
  totals?: { perAccount?: Record<string, { entries: number; debit: string; credit: string }> }
  files?: { name: string; size: number; sha256: string; crc32: number }[]
}

export type OpenedBackup = {
  kind: 'zip' | 'json'
  file: File
  entries: Map<string, ZipEntryInfo>
  data: Row
  manifest: Manifest | null
  settings: { key: string; value: string }[]
}

export type DryRunReport = {
  ok: boolean
  kind: 'zip' | 'json'
  createdAt: string | null
  counts: Record<string, number>
  pictureRows: number
  lines: string[]
  problems: string[]
  warnings: string[]
}

export type RestoreReport = { ok: boolean; lines: string[]; problems: string[]; warnings: string[] }

const rowsOf = (data: Row, key: string): Row[] => (Array.isArray(data[key]) ? (data[key] as Row[]) : [])
const minor = (v: unknown) => Math.round(Number(v ?? 0) * 100) || 0
const money = (m: number) => (m / 100).toFixed(2)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e))

function chunks<T>(list: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
  return out
}

// ---------------------------------------------------------------------------
// Opening a file
// ---------------------------------------------------------------------------

// Zips that were re-saved by another program may add folder entries, macOS
// junk files, or wrap everything in one extra top-level folder. Tidy that up.
function normalizeEntries(list: ZipEntryInfo[]): Map<string, ZipEntryInfo> {
  let files = list.filter(
    (e) => !e.name.endsWith('/') && !e.name.startsWith('__MACOSX/') && !/(^|\/)(\.DS_Store|Thumbs\.db)$/.test(e.name)
  )
  if (!files.some((e) => e.name === 'data.json')) {
    const inner = files.find((e) => /^[^/]+\/data\.json$/.test(e.name))
    if (inner) {
      const prefix = inner.name.slice(0, inner.name.length - 'data.json'.length)
      files = files.filter((e) => e.name.startsWith(prefix)).map((e) => ({ ...e, name: e.name.slice(prefix.length) }))
    }
  }
  return new Map(files.map((e) => [e.name, e]))
}

export async function openBackup(file: File): Promise<OpenedBackup> {
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer())
  const isZip = head[0] === 0x50 && head[1] === 0x4b

  if (!isZip) {
    let data: unknown
    try {
      data = JSON.parse(await file.text())
    } catch {
      throw new Error('This file is not a backup: it is neither a zip made by "Create Backup" nor a JSON backup.')
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error('This JSON file is not a backup (expected an object).')
    }
    return { kind: 'json', file, entries: new Map(), data: data as Row, manifest: null, settings: [] }
  }

  let list: ZipEntryInfo[]
  try {
    list = await readCentralDirectory(file)
  } catch (e) {
    throw new Error(
      `This zip cannot be read (${msg(e)}). Use the original file made by "Create Backup"; ` +
        'zips that were re-saved or re-compressed by another program are not supported.'
    )
  }
  const entries = normalizeEntries(list)

  const readJson = async (name: string): Promise<unknown | null> => {
    const e = entries.get(name)
    if (!e) return null
    const bytes = await readEntryData(file, e)
    if (!bytes || crc32(bytes) !== e.crc) throw new Error(`${name} is damaged inside the zip.`)
    try {
      return JSON.parse(new TextDecoder().decode(bytes))
    } catch {
      throw new Error(`${name} is not valid JSON.`)
    }
  }

  const data = (await readJson('data.json')) as Row | null
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('This zip has no usable data.json, so it is not a backup made by this app.')
  }
  const manifest = (await readJson('manifest.json')) as Manifest | null
  const rawSettings = await readJson('app_settings.json')
  const settings = Array.isArray(rawSettings)
    ? (rawSettings as Row[])
        .filter((r) => r && typeof r.key === 'string' && r.value != null)
        .map((r) => ({ key: String(r.key), value: String(r.value) }))
    : []

  return { kind: 'zip', file, entries, data, manifest, settings }
}

// ---------------------------------------------------------------------------
// Dry run: checks everything, changes nothing
// ---------------------------------------------------------------------------

export async function dryRunBackup(opened: OpenedBackup, onProgress?: Progress): Promise<DryRunReport> {
  const problems: string[] = []
  const warnings: string[] = []
  const lines: string[] = []
  const add = (list: string[], m: string) => {
    if (list.length < 40) list.push(m)
  }
  const { data, manifest } = opened

  if (typeof data.version !== 'number') add(problems, 'The backup has no version number.')

  const counts: Record<string, number> = {}
  for (const s of SECTIONS) counts[s.table] = rowsOf(data, s.key).length
  if (Object.values(counts).every((n) => n === 0)) add(problems, 'The backup contains no records.')

  const declared = data.counts as Record<string, unknown> | undefined
  if (declared && typeof declared === 'object') {
    for (const s of SECTIONS) {
      if (declared[s.table] !== undefined && declared[s.table] !== counts[s.table]) {
        add(problems, `Row count mismatch inside the backup for ${s.table}.`)
      }
    }
  }

  const docs = rowsOf(data, 'accountDocuments')

  if (opened.kind === 'json') {
    add(warnings, 'This is a data-only backup: it has no picture files and no fingerprints, so only row counts can be checked.')
    if (docs.length > 0) {
      add(warnings, `${docs.length} picture link(s) will be restored, but the picture files themselves must already be in storage.`)
    }
  } else {
    // Whole-file check: every entry's bytes must match its recorded CRC and,
    // where the manifest lists it, its SHA-256 fingerprint.
    const shaByName = new Map((manifest?.files ?? []).map((f) => [f.name, f.sha256]))
    if (!manifest) add(warnings, 'This zip has no manifest.json, so file fingerprints cannot be checked.')
    if (manifest?.status && manifest.status !== 'complete') {
      add(warnings, 'This backup was marked INCOMPLETE when it was made. ' + (manifest.problems ?? []).slice(0, 3).join(' '))
    }
    const expected = [...opened.entries.values()].map((e) => ({ name: e.name, size: e.size, crc: e.crc }))
    const checkProblems = await verifyZipContents(
      opened.file,
      expected,
      async (name, bytes) => {
        const want = shaByName.get(name)
        if (!want) return null
        return (await sha256Hex(bytes)) === want ? null : `Fingerprint mismatch (file was changed or damaged): ${name}`
      },
      (done, total) => onProgress?.({ phase: 'check', done, total, message: `Checking the file… ${done} of ${total}` }),
      [...opened.entries.values()]
    )
    for (const p of checkProblems) add(problems, p)
    for (const f of manifest?.files ?? []) {
      if (!opened.entries.has(f.name)) add(problems, `Missing from the zip: ${f.name}`)
    }

    // Row counts and ledger totals against what the backup recorded.
    if (manifest?.tables) {
      for (const s of SECTIONS) {
        const t = manifest.tables[s.table]
        if (t && t.read !== counts[s.table]) {
          add(problems, `${s.table}: backup recorded ${t.read} rows but data.json has ${counts[s.table]}.`)
        }
      }
    }
    const perAccount = manifest?.totals?.perAccount
    if (perAccount) {
      const acc = new Map<string, { entries: number; debit: number; credit: number }>()
      for (const e of rowsOf(data, 'entries')) {
        const id = String(e.account_id)
        const a = acc.get(id) ?? { entries: 0, debit: 0, credit: 0 }
        a.entries++
        a.debit += minor(e.debit)
        a.credit += minor(e.credit)
        acc.set(id, a)
      }
      let bad = 0
      for (const [id, want] of Object.entries(perAccount)) {
        const got = acc.get(id)
        if (!got || got.entries !== want.entries || money(got.debit) !== want.debit || money(got.credit) !== want.credit) {
          if (++bad <= 3) add(problems, `Ledger totals for account ${id} differ from what the backup recorded.`)
        }
      }
      if (bad > 3) add(problems, `${bad} accounts in total have ledger totals that differ from the backup record.`)
      if (acc.size !== Object.keys(perAccount).length) add(problems, 'The set of accounts with ledger entries differs from the backup record.')
    }

    // Every picture row needs its file in the zip, with the recorded size.
    let present = 0
    const referenced = new Set<string>()
    for (const d of docs) {
      const path = String(d.storage_path ?? '')
      const entry = opened.entries.get(`pictures/${path}`)
      referenced.add(`pictures/${path}`)
      if (!entry) {
        add(problems, `Picture file missing from the zip: ${path}`)
      } else if (d.size_bytes != null && Number(d.size_bytes) !== entry.size) {
        add(problems, `Picture has a different size than recorded: ${path}`)
      } else {
        present++
      }
    }
    const extra = [...opened.entries.keys()].filter((n) => n.startsWith('pictures/') && n !== 'pictures/INDEX.csv' && !referenced.has(n)).length
    if (extra > 0) add(warnings, `${extra} picture file(s) in the zip are not linked to any record and will be ignored.`)
    lines.push(`Pictures: ${present} of ${docs.length} present in the zip`)
  }

  lines.unshift(
    `Accounts: ${counts.accounts} · ledger entries: ${counts.ledger_entries} · daily entries: ${counts.daily_entries} · day-book entries: ${counts.daybook_entries}`
  )
  const createdAt = manifest?.createdAt ?? (typeof data.timestamp === 'string' ? data.timestamp : null)
  if (createdAt) lines.unshift(`Backup made: ${createdAt}`)
  if (opened.kind === 'zip' && problems.length === 0) {
    lines.push(`All ${opened.entries.size} files in the zip passed the integrity check ✓`)
    if ([...opened.entries.values()].some((e) => e.method === 8)) {
      lines.push('This zip was re-compressed by another program; every file still matches its fingerprint ✓')
    }
  }

  return { ok: problems.length === 0, kind: opened.kind, createdAt, counts, pictureRows: docs.length, lines, problems, warnings }
}

// ---------------------------------------------------------------------------
// The restore
// ---------------------------------------------------------------------------

async function uploadWithRetry(fn: () => Promise<{ error: { message: string } | null }>): Promise<string | null> {
  let last = 'unknown error'
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fn()
    if (!res.error) return null
    last = res.error.message
    await sleep(500 * (attempt + 1))
  }
  return last
}

export async function runRestore(opened: OpenedBackup, mode: RestoreMode, onProgress?: Progress): Promise<RestoreReport> {
  const progress = (phase: string, done: number, total: number, message: string) => onProgress?.({ phase, done, total, message })
  const supabase = createClient()
  const problems: string[] = []
  const warnings: string[] = []
  const lines: string[] = []
  const data = opened.data
  const docs = rowsOf(data, 'accountDocuments')

  // 1. Pictures first ---------------------------------------------------------
  let uploaded = 0
  let already = 0
  if (opened.kind === 'zip' && docs.length > 0) {
    const paths = docs.map((d) => String(d.storage_path ?? '')).filter(Boolean)
    const missing: string[] = []
    for (const batch of chunks(paths, 100)) {
      const r = await listMissingPictures(batch)
      if (!r.ok) throw new Error(r.error)
      missing.push(...r.missing)
    }
    already = paths.length - missing.length
    const failed: string[] = []
    let done = 0
    progress('pictures', 0, missing.length, `Uploading pictures… 0 of ${missing.length}`)
    for (const batch of chunks(missing, 25)) {
      const t = await createPictureUploadTargets(batch)
      if (!t.ok) throw new Error(t.error)
      for (const group of chunks(t.targets, 5)) {
        await Promise.all(
          group.map(async (target) => {
            const entry = opened.entries.get(`pictures/${target.path}`)
            const bytes = entry ? await readEntryData(opened.file, entry) : null
            if (!entry || !bytes || crc32(bytes) !== entry.crc) {
              failed.push(`${target.path}: damaged or missing in the zip`)
              return
            }
            const err = await uploadWithRetry(() =>
              supabase.storage
                .from(PICTURE_BUCKET)
                .uploadToSignedUrl(target.path, target.token, new Blob([bytes as BlobPart], { type: 'image/jpeg' }), { contentType: 'image/jpeg' })
            )
            if (err) failed.push(`${target.path}: ${err}`)
            else uploaded++
            progress('pictures', ++done, missing.length, `Uploading pictures… ${done} of ${missing.length}`)
          })
        )
      }
    }
    if (failed.length > 0) {
      throw new Error(
        `${failed.length} picture(s) could not be uploaded, so nothing in your data was changed. ` +
          `Please try again. First problem: ${failed[0]}`
      )
    }
  }

  // 2. Hand the data to the server through private storage --------------------
  progress('stage', 0, 1, 'Sending the data to the server…')
  const prep = await prepareRestoreUpload()
  if (!prep.ok) throw new Error(prep.error)
  let dataBlob: Blob = opened.file
  if (opened.kind === 'zip') {
    const e = opened.entries.get('data.json')
    const bytes = e ? await readEntryData(opened.file, e) : null
    if (!bytes) throw new Error('data.json could not be read from the zip.')
    dataBlob = new Blob([bytes as BlobPart], { type: 'application/json' })
  }
  const up = await supabase.storage
    .from(STAGING_BUCKET)
    .uploadToSignedUrl(prep.path, prep.token, dataBlob, { contentType: 'application/json' })
  if (up.error) throw new Error(`Could not send the data: ${up.error.message}`)

  progress('restore', 0, 1, mode === 'replace' ? 'Replacing the database… (do not close this page)' : 'Merging into the database… (do not close this page)')
  const res = await runStagedRestore(prep.path, mode)
  if (!res.ok) throw new Error(res.error)

  // 3. Settings (financial-year start month etc.) ---------------------------
  if (opened.settings.length > 0) {
    const s = await restoreAppSettings(opened.settings)
    if (!s.ok) warnings.push(`Settings were not restored: ${s.error}`)
  }

  // 4. Read everything back and compare ---------------------------------------
  progress('verify', 0, SECTIONS.length, 'Checking the restored data…')
  let step = 0
  for (const s of SECTIONS) {
    const want = rowsOf(data, s.key)
    const dbCount = await countRows(supabase, s.table)
    if (mode === 'replace' ? dbCount !== want.length : dbCount < want.length) {
      problems.push(`${s.table}: expected ${mode === 'replace' ? '' : 'at least '}${want.length} rows but found ${dbCount}.`)
    }
    const dbRows = await fetchAll(supabase, s.table)
    const byId = new Map(dbRows.map((r) => [String(r.id), r]))
    let absent = 0
    let different = 0
    for (const b of want) {
      const d = byId.get(String(b.id))
      if (!d) {
        absent++
        continue
      }
      for (const f of s.compare) {
        const same = f === 'debit' || f === 'credit' ? minor(b[f]) === minor(d[f]) : String(b[f] ?? '') === String(d[f] ?? '')
        if (!same) {
          different++
          break
        }
      }
    }
    if (absent > 0) problems.push(`${s.table}: ${absent} restored row(s) are missing from the database.`)
    if (different > 0) problems.push(`${s.table}: ${different} row(s) differ from the backup (amounts, dates or links).`)
    lines.push(`${s.table}: ${want.length} in backup → ${dbCount} in database${absent + different === 0 && !problems.some((p) => p.startsWith(s.table)) ? ' ✓' : ' ⚠'}`)
    progress('verify', ++step, SECTIONS.length, `Checking the restored data… ${step} of ${SECTIONS.length}`)
  }

  // 5. Picture files really in storage, with the right sizes -------------------
  if (docs.length > 0) {
    const items = docs.map((d) => ({ path: String(d.storage_path ?? ''), size: d.size_bytes == null ? null : Number(d.size_bytes) }))
    let missingCount = 0
    let mismatchCount = 0
    for (const batch of chunks(items, 300)) {
      const r = await checkPicturesInStorage(batch)
      if (!r.ok) {
        warnings.push(`Pictures could not be checked: ${r.error}`)
        break
      }
      missingCount += r.missing.length
      mismatchCount += r.sizeMismatch.length
    }
    const list = opened.kind === 'zip' ? problems : warnings
    if (missingCount > 0) list.push(`${missingCount} picture file(s) are missing from storage.`)
    if (mismatchCount > 0) list.push(`${mismatchCount} picture file(s) in storage have a different size than recorded.`)
    lines.push(
      opened.kind === 'zip'
        ? `Pictures: ${docs.length} linked · ${uploaded} uploaded · ${already} already in storage${missingCount + mismatchCount === 0 ? ' ✓' : ' ⚠'}`
        : `Pictures: ${docs.length} links restored${missingCount === 0 ? ' · all files found in storage ✓' : ` · ${missingCount} file(s) not found in storage ⚠`}`
    )
  }

  return { ok: problems.length === 0, lines, problems, warnings }
}
