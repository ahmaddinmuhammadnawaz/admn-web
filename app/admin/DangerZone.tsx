'use client'

import { useState, useTransition } from 'react'
import Link from 'next/link'
import { ConfirmModal } from '@/components/ConfirmModal'
import { AlertModal } from '@/components/AlertModal'
import { wipeAllData } from './actions'

export default function DangerZone() {
  const [open, setOpen] = useState(false)
  const [pending, start] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)

  const confirm = (typed?: string) => {
    start(async () => {
      const res = await wipeAllData(typed)
      setOpen(false)
      if (res.success) setDone(true)
      else setError(res.error)
    })
  }

  return (
    <>
      {done && <p className="mb-4 text-sm font-medium text-green-700">All data has been deleted.</p>}
      <div className="bg-white rounded-2xl border border-[#E5E7EB] p-5">
        <h3 className="font-bold text-gray-900">Wipe all data</h3>
        <p className="text-sm text-gray-500 mt-1 mb-4">
          Permanently deletes all accounts, folders, pages and ledger entries. Create a backup first from{' '}
          <Link href="/settings" className="underline font-semibold text-gray-700">Settings</Link>.
        </p>
        <button
          onClick={() => setOpen(true)}
          className="bg-[#DC2626] text-white font-semibold text-sm px-5 min-h-[42px] rounded-xl hover:bg-red-700 transition-colors"
        >
          Wipe all data
        </button>
      </div>
      <ConfirmModal
        isOpen={open}
        onClose={() => setOpen(false)}
        onConfirm={confirm}
        isLoading={pending}
        isDestructive
        requireWord="WIPE DATA"
        title="Wipe All Data"
        confirmText="Yes, Delete Everything"
        description="Are you absolutely sure? ALL accounts, folders, and entries across the entire application will be erased permanently."
      />
      <AlertModal isOpen={Boolean(error)} onClose={() => setError(null)} title="Wipe failed" message={error ?? ''} />
    </>
  )
}
