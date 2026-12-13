'use client'

import { useState, useTransition } from 'react'
import Link from 'next/link'
import { ConfirmModal } from '@/components/ConfirmModal'
import { AlertModal } from '@/components/AlertModal'
import { reopenPage } from './actions'

export type PageRow = {
  id: string
  work_date: string
  page_no: string
  is_transferred: boolean
  entry_count: number
  ledger_count: number
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const fmtDate = (s: string) => {
  const [y, m, d] = s.split('-')
  return `${Number(d)} ${MONTHS[Number(m) - 1]} ${y}`
}

export default function ReopenPanel({
  pageTable,
  pages,
  filtered,
}: {
  pageTable: 'daily_pages' | 'daybook_pages'
  pages: PageRow[]
  filtered: boolean
}) {
  const [target, setTarget] = useState<PageRow | null>(null)
  const [pending, start] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ message: string; href: string } | null>(null)
  const base = pageTable === 'daily_pages' ? '/daily' : '/daybook'

  const confirm = () => {
    if (!target) return
    const page = target
    start(async () => {
      const res = await reopenPage(pageTable, page.id)
      setTarget(null)
      if (res.success) setNotice({ message: res.message ?? 'Done.', href: `${base}/${page.id}` })
      else setError(res.error)
    })
  }

  return (
    <>
      {notice && (
        <div className="bg-white rounded-2xl border border-[#E5E7EB] p-4 text-sm text-gray-700">
          {notice.message}{' '}
          <Link href={notice.href} className="font-semibold text-gray-900 underline whitespace-nowrap">
            Open page
          </Link>
        </div>
      )}

      {pages.length === 0 ? (
        <div className="bg-white rounded-2xl border border-[#E5E7EB] py-12 text-center">
          <p className="text-sm font-semibold text-gray-700">No pages found</p>
          <p className="text-xs text-gray-400 mt-1">
            {filtered ? 'Nothing matches these dates.' : 'There are no pages yet.'}
          </p>
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-[#E5E7EB] divide-y divide-[#EEF0F2] overflow-hidden">
          {pages.map((p) => {
            const stale = !p.is_transferred && p.ledger_count > 0
            const canAct = p.is_transferred || stale
            const dot = stale ? 'bg-red-500' : p.is_transferred ? 'bg-green-500' : 'bg-amber-400'
            const status = stale ? `Stale ledger copies (${p.ledger_count})` : p.is_transferred ? 'Transferred' : 'Open'
            return (
              <div key={p.id} className="flex items-center justify-between gap-4 px-4 py-3.5">
                <div className="min-w-0">
                  <div className="text-[15px] font-semibold text-gray-900 tnum">{fmtDate(p.work_date)}</div>
                  <div className="mt-1 flex items-center gap-1.5 text-xs text-gray-500">
                    <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dot}`} />
                    <span className={stale ? 'text-red-600' : ''}>{status}</span>
                    <span className="text-gray-300">·</span>
                    <span>{p.entry_count} {p.entry_count === 1 ? 'entry' : 'entries'}</span>
                  </div>
                </div>
                <div className="flex flex-col items-end gap-1.5 shrink-0">
                  <span className="text-xs text-gray-400 tnum">Page {p.page_no}</span>
                  {canAct ? (
                    <button
                      onClick={() => setTarget(p)}
                      className="min-h-[38px] px-4 rounded-lg text-sm font-semibold bg-[#131924] text-white hover:bg-gray-800 active:scale-[0.97] transition-all"
                    >
                      {stale ? 'Repair' : 'Reopen'}
                    </button>
                  ) : (
                    <Link
                      href={`${base}/${p.id}`}
                      className="min-h-[38px] px-4 flex items-center rounded-lg text-sm font-semibold text-gray-700 border border-[#E5E7EB] hover:bg-gray-50 transition-colors"
                    >
                      Open
                    </Link>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {pages.length >= 100 && (
        <p className="text-xs text-gray-400">Showing the latest 100. Narrow the dates to see others.</p>
      )}

      <ConfirmModal
        isOpen={Boolean(target)}
        onClose={() => setTarget(null)}
        onConfirm={confirm}
        isLoading={pending}
        title={target && !target.is_transferred ? 'Repair page' : 'Reopen page'}
        confirmText={target && !target.is_transferred ? 'Remove stale copies' : 'Reopen page'}
        description={
          target
            ? `This removes the ${target.ledger_count} ledger entr${target.ledger_count === 1 ? 'y' : 'ies'} created from this page${target.is_transferred ? ' and unlocks the page for editing' : ''}. Any manual edits made to those ledger rows are lost. Transferring the page again recreates them from the page.`
            : ''
        }
      />
      <AlertModal
        isOpen={Boolean(error)}
        onClose={() => setError(null)}
        title="Could not complete"
        message={error ?? ''}
      />
    </>
  )
}
