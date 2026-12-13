'use client'

import { useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Upload, CheckCircle2, AlertTriangle, Loader2, ShieldCheck } from 'lucide-react'
import type { BackupProgress } from '@/utils/backup/export'
import {
  openBackup,
  dryRunBackup,
  runRestore,
  type OpenedBackup,
  type DryRunReport,
  type RestoreReport,
  type RestoreMode,
} from '@/utils/backup/restore'

type WakeLockLike = { release(): Promise<void> }

export default function RestoreBackupPanel() {
  const router = useRouter()
  const inputRef = useRef<HTMLInputElement>(null)

  const [fileName, setFileName] = useState('')
  const [opened, setOpened] = useState<OpenedBackup | null>(null)
  const [dry, setDry] = useState<DryRunReport | null>(null)
  const [checking, setChecking] = useState(false)
  const [mode, setMode] = useState<RestoreMode>('merge')
  const [confirmWord, setConfirmWord] = useState('')
  const [haveBackup, setHaveBackup] = useState(false)
  const [running, setRunning] = useState(false)
  const [progress, setProgress] = useState<BackupProgress | null>(null)
  const [result, setResult] = useState<RestoreReport | null>(null)
  const [error, setError] = useState<string | null>(null)

  const reset = () => {
    setOpened(null)
    setDry(null)
    setResult(null)
    setError(null)
    setConfirmWord('')
    setHaveBackup(false)
    setMode('merge')
  }

  const onPick = async (file: File | undefined) => {
    reset()
    if (!file) {
      setFileName('')
      return
    }
    setFileName(file.name)
    setChecking(true)
    setProgress({ phase: 'check', done: 0, total: 1, message: 'Opening the file…' })
    try {
      const o = await openBackup(file)
      setOpened(o)
      setDry(await dryRunBackup(o, setProgress))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'This file could not be read.')
    } finally {
      setChecking(false)
      setProgress(null)
    }
  }

  const canRestore =
    !!opened &&
    !!dry?.ok &&
    !running &&
    !checking &&
    (mode === 'merge' || (confirmWord === 'REPLACE' && haveBackup))

  const start = async () => {
    if (!opened || !canRestore) return
    setError(null)
    setResult(null)
    setRunning(true)
    setProgress({ phase: 'start', done: 0, total: 1, message: 'Starting…' })

    let wakeLock: WakeLockLike | null = null
    try {
      const nav = navigator as Navigator & { wakeLock?: { request(type: 'screen'): Promise<WakeLockLike> } }
      wakeLock = (await nav.wakeLock?.request('screen')) ?? null
    } catch {
      /* not supported or denied: fine */
    }
    const warnLeave = (ev: BeforeUnloadEvent) => ev.preventDefault()
    window.addEventListener('beforeunload', warnLeave)

    try {
      const r = await runRestore(opened, mode, setProgress)
      setResult(r)
      router.refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The restore failed.')
    } finally {
      window.removeEventListener('beforeunload', warnLeave)
      await wakeLock?.release().catch(() => undefined)
      setRunning(false)
      setProgress(null)
    }
  }

  const pct = progress && progress.total > 0 ? Math.min(100, Math.round((progress.done / progress.total) * 100)) : 0

  return (
    <div className="bg-[#F7F8FA] p-5 rounded-xl border border-[#E5E7EB]">
      <h3 className="font-bold text-gray-900 mb-1">Restore from Backup</h3>
      <p className="text-sm text-gray-500 mb-4">
        Choose a backup file. It is checked completely first. nothing changes until you press Restore. Zip backups
        bring back the pictures too; old <code className="bg-gray-200 px-1 rounded">.json</code> backups bring back
        data only.
      </p>

      <div className="relative">
        <input
          ref={inputRef}
          type="file"
          accept=".zip,.json,application/zip,application/json"
          disabled={running || checking}
          onChange={(e) => onPick(e.target.files?.[0])}
          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10 disabled:cursor-not-allowed"
        />
        <div
          className={`w-full bg-white border ${fileName ? 'border-[#131924] ring-1 ring-[#131924]' : 'border-[#E5E7EB]'} py-3 px-4 rounded-xl text-sm truncate flex items-center gap-2`}
        >
          <Upload size={18} className={fileName ? 'text-[#131924]' : 'text-gray-400'} />
          <span className={fileName ? 'text-gray-900 font-medium' : 'text-gray-400'}>
            {fileName || 'Tap to choose a backup file (.zip or .json)…'}
          </span>
        </div>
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

      {dry && !result && (
        <div
          className={`mt-4 rounded-xl p-4 border text-sm ${dry.ok ? 'bg-green-50 border-green-200 text-green-900' : 'bg-red-50 border-red-200 text-red-900'}`}
        >
          <div className="flex items-center gap-2 font-bold mb-2">
            {dry.ok ? <ShieldCheck size={18} /> : <AlertTriangle size={18} />}
            {dry.ok ? 'File checked: safe to restore' : 'This file has problems: it cannot be restored'}
          </div>
          <ul className="space-y-0.5 mb-2">
            {dry.lines.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
          {dry.problems.length > 0 && (
            <ul className="list-disc pl-5 space-y-1 font-semibold">
              {dry.problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
          {dry.warnings.length > 0 && (
            <ul className="list-disc pl-5 space-y-1 mt-2 text-amber-900">
              {dry.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {dry?.ok && !result && (
        <div className="mt-4 flex flex-col gap-3">
          <label
            className={`flex gap-3 p-4 rounded-xl border cursor-pointer ${mode === 'merge' ? 'bg-white border-[#131924] ring-1 ring-[#131924]' : 'bg-white border-[#E5E7EB]'}`}
          >
            <input type="radio" name="restoreMode" checked={mode === 'merge'} onChange={() => setMode('merge')} className="w-5 h-5 mt-0.5" />
            <span>
              <span className="font-bold text-gray-900 block">Merge (safe)</span>
              <span className="text-sm text-gray-500">
                Updates existing records and adds missing ones. Anything not in the file is kept.
              </span>
            </span>
          </label>
          <label
            className={`flex gap-3 p-4 rounded-xl border cursor-pointer ${mode === 'replace' ? 'bg-red-50 border-red-500 ring-1 ring-red-500' : 'bg-white border-[#E5E7EB]'}`}
          >
            <input type="radio" name="restoreMode" checked={mode === 'replace'} onChange={() => setMode('replace')} className="w-5 h-5 mt-0.5" />
            <span>
              <span className="font-bold text-red-700 flex items-center gap-1.5">
                <AlertTriangle size={16} /> Replace everything (destructive)
              </span>
              <span className="text-sm text-red-600/80">
                Deletes all current accounts, entries and pictures, then loads exactly what is in the file.
              </span>
            </span>
          </label>

          {mode === 'replace' && (
            <div className="p-4 bg-red-50 rounded-xl border border-red-100">
              <label className="flex gap-2 text-sm text-red-900 mb-3 cursor-pointer">
                <input type="checkbox" checked={haveBackup} onChange={(e) => setHaveBackup(e.target.checked)} className="w-4 h-4 mt-0.5" />
                <span>I have just made a Backup of the current data and saved it safely.</span>
              </label>
              <label className="block text-sm font-medium text-red-800 mb-2">
                Type <span className="font-bold select-all">REPLACE</span> to confirm
              </label>
              <input
                type="text"
                value={confirmWord}
                onChange={(e) => setConfirmWord(e.target.value)}
                placeholder="REPLACE"
                autoComplete="off"
                className="w-full px-4 py-2.5 rounded-lg border border-red-200 focus:ring-1 focus:ring-red-500 focus:outline-none text-red-900 bg-white"
              />
            </div>
          )}

          <button
            onClick={start}
            disabled={!canRestore}
            className={`font-bold py-3.5 px-6 rounded-xl text-white flex items-center justify-center gap-2 transition disabled:opacity-50 disabled:cursor-not-allowed ${mode === 'replace' ? 'bg-[#DC2626] hover:bg-red-700' : 'bg-[#131924] hover:bg-[#232B38]'}`}
          >
            {running && <Loader2 size={18} className="animate-spin" />}
            {running ? 'Restoring… keep this page open' : mode === 'replace' ? 'Replace everything' : 'Start Restore'}
          </button>
        </div>
      )}

      {result && (
        <div
          className={`mt-4 rounded-xl p-4 border text-sm ${result.ok ? 'bg-green-50 border-green-200 text-green-900' : 'bg-amber-50 border-amber-300 text-amber-900'}`}
        >
          <div className="flex items-center gap-2 font-bold mb-2">
            {result.ok ? <CheckCircle2 size={18} /> : <AlertTriangle size={18} />}
            {result.ok ? 'Restore complete and verified' : 'Restore finished, but the check found problems'}
          </div>
          <ul className="space-y-0.5 mb-2">
            {result.lines.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
          {result.problems.length > 0 && (
            <ul className="list-disc pl-5 space-y-1 font-semibold">
              {result.problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
          {result.warnings.length > 0 && (
            <ul className="list-disc pl-5 space-y-1 mt-2">
              {result.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}
