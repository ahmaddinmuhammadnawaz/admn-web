'use client'

import { useRef, useState } from 'react'
import { Archive, CheckCircle2, AlertTriangle, Loader2, Share2, X } from 'lucide-react'
import {
  createBackupSink,
  deliverFile,
  runBackup,
  type BackupProgress,
  type BackupReport,
} from '@/utils/backup/export'

type WakeLockLike = { release(): Promise<void> }

function mb(n: number) {
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

export default function BackupExportPanel() {
  const [running, setRunning] = useState(false)
  const [progress, setProgress] = useState<BackupProgress | null>(null)
  const [report, setReport] = useState<BackupReport | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pendingFile, setPendingFile] = useState<File | null>(null)
  const [savedToDisk, setSavedToDisk] = useState(false)
  const abortRef = useRef<AbortController | null>(null)

  const start = async () => {
    setError(null)
    setReport(null)
    setPendingFile(null)
    setSavedToDisk(false)

    const fileName = `ADMN_Backup_${new Date().toISOString().slice(0, 10)}.zip`

    // Must be the first await in the click handler (browser security rule for
    // the "save as" dialog on Chromebook / desktop).
    let sink
    try {
      sink = await createBackupSink(fileName)
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return // user cancelled the dialog
      setError('Could not prepare the backup file.')
      return
    }

    const controller = new AbortController()
    abortRef.current = controller
    setRunning(true)
    setProgress({ phase: 'count', done: 0, total: 1, message: 'Starting…' })

    // Keep the phone awake while running, and warn before leaving the page.
    let wakeLock: WakeLockLike | null = null
    try {
      const nav = navigator as Navigator & {
        wakeLock?: { request(type: 'screen'): Promise<WakeLockLike> }
      }
      wakeLock = (await nav.wakeLock?.request('screen')) ?? null
    } catch {
      /* not supported or denied: fine */
    }
    const warnLeave = (ev: BeforeUnloadEvent) => {
      ev.preventDefault()
    }
    window.addEventListener('beforeunload', warnLeave)

    try {
      const result = await runBackup(sink, { onProgress: setProgress, signal: controller.signal })
      setReport(result)
      // Phones: the file is built in the browser; the user taps "Save / Share" to keep it.
      // Chromebook / desktop: it was already written to the file the user chose.
      setPendingFile(sink.kind === 'memory' ? result.file : null)
      setSavedToDisk(sink.kind === 'disk')
    } catch (e) {
      await sink.abort()
      if (e instanceof DOMException && e.name === 'AbortError') {
        setError('Backup cancelled. Nothing was saved.')
      } else {
        setError(e instanceof Error ? e.message : 'Backup failed.')
      }
    } finally {
      window.removeEventListener('beforeunload', warnLeave)
      await wakeLock?.release().catch(() => undefined)
      setRunning(false)
      setProgress(null)
      abortRef.current = null
    }
  }

  const pct = progress && progress.total > 0 ? Math.min(100, Math.round((progress.done / progress.total) * 100)) : 0

  return (
    <div className="bg-[#F7F8FA] p-5 rounded-xl border border-[#E5E7EB]">
      <h3 className="font-bold text-gray-900 mb-1">Backup (data + pictures)</h3>
      <p className="text-sm text-gray-500 mb-4">
        One zip file with all records, every picture, spreadsheet copies of each table, and a checklist that proves
        nothing is missing. After saving, the file is opened again and checked. Keep this screen open until it
        finishes. The file contains personal and financial information. store it somewhere private.
      </p>

      <div className="flex flex-wrap gap-3">
        <button
          onClick={start}
          disabled={running}
          className="bg-[#131924] text-white font-bold py-3.5 px-6 rounded-xl shadow-[0_4px_12px_rgba(0,0,0,0.1)] hover:bg-[#232B38] transition disabled:opacity-60 flex items-center justify-center gap-2"
        >
          {running ? <Loader2 size={18} className="animate-spin" /> : <Archive size={18} strokeWidth={2.5} />}
          {running ? 'Backing up…' : 'Create Backup'}
        </button>
        {running && (
          <button
            onClick={() => abortRef.current?.abort()}
            className="bg-white border border-[#E5E7EB] text-gray-700 font-bold py-3.5 px-5 rounded-xl flex items-center gap-2"
          >
            <X size={18} /> Cancel
          </button>
        )}
      </div>

      {progress && (
        <div className="mt-4">
          <div className="h-2 w-full bg-gray-200 rounded-full overflow-hidden">
            <div className="h-full bg-[#131924] transition-all" style={{ width: `${pct}%` }} />
          </div>
          <p className="text-sm text-gray-600 mt-2">{progress.message}</p>
        </div>
      )}

      {error && (
        <div className="mt-4 flex gap-2 text-sm text-red-700 bg-red-50 border border-red-200 rounded-xl p-3">
          <AlertTriangle size={18} className="shrink-0 mt-0.5" /> <span>{error}</span>
        </div>
      )}

      {report && (
        <div
          className={`mt-4 rounded-xl p-4 border text-sm ${
            report.ok ? 'bg-green-50 border-green-200 text-green-900' : 'bg-amber-50 border-amber-300 text-amber-900'
          }`}
        >
          <div className="flex items-center gap-2 font-bold mb-2">
            {report.ok ? <CheckCircle2 size={18} /> : <AlertTriangle size={18} />}
            {report.ok ? 'Backup complete and verified' : 'Backup finished, but something needs attention'}
          </div>
          <p className="mb-2">
            {report.fileName} · {mb(report.sizeBytes)}
          </p>
          <ul className="space-y-0.5 mb-2">
            {report.lines.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
          {report.problems.length > 0 && (
            <ul className="list-disc pl-5 space-y-1 font-semibold">
              {report.problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
          {report.warnings.length > 0 && (
            <ul className="list-disc pl-5 space-y-1 mt-2">
              {report.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          )}
          {savedToDisk && <p className="mt-2 font-semibold">Saved to the location you chose.</p>}
          {pendingFile && (
            <button
              onClick={() => deliverFile(pendingFile)}
              className="mt-3 bg-[#131924] text-white font-bold py-3 px-5 rounded-xl flex items-center gap-2"
            >
              <Share2 size={18} /> Save / Share backup file
            </button>
          )}
        </div>
      )}
    </div>
  )
}
