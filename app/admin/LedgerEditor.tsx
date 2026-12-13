'use client'

import { useState, useTransition, type FormEvent, type ReactNode } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Loader2 } from 'lucide-react'
import { ConfirmModal } from '@/components/ConfirmModal'
import { AlertModal } from '@/components/AlertModal'
import { addLedgerEntry, deleteLedgerEntry, updateLedgerEntry } from './actions'

export type LedgerRow = {
  id: string
  account_id: string
  debit: number | string
  credit: number | string
  page_no: string | null
  detail: string | null
  reference: string | null
  entry_date: string
  source_page_id: string | null
}
type AccountOpt = { id: string; name: string; status: string }

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const fmtDate = (s: string) => {
  const [y, m, d] = s.split('-')
  return `${Number(d)} ${MONTHS[Number(m) - 1]} ${y}`
}
const money = (v: number | string) =>
  Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export default function LedgerEditor({
  accounts,
  accountId,
  rows,
  page,
  hasMore,
  from,
  to,
  filter,
}: {
  accounts: AccountOpt[]
  accountId: string
  rows: LedgerRow[]
  page: number
  hasMore: boolean
  from: string
  to: string
  filter: ReactNode
}) {
  const router = useRouter()
  const [unlocked, setUnlocked] = useState(false)
  const [editing, setEditing] = useState<LedgerRow | 'new' | null>(null)
  const [deleting, setDeleting] = useState<LedgerRow | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()

  const url = (o: { account?: string; page?: number }) => {
    const p = new URLSearchParams({ tab: 'ledger' })
    if (o.account) p.set('account', o.account)
    if (from) p.set('from', from)
    if (to) p.set('to', to)
    if (o.page) p.set('page', String(o.page))
    return `?${p.toString()}`
  }

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const fd = new FormData(e.currentTarget)
    const target = editing
    start(async () => {
      const res =
        target === 'new' ? await addLedgerEntry(fd) : await updateLedgerEntry((target as LedgerRow).id, fd)
      if (res.success) setEditing(null)
      else setError(res.error)
    })
  }

  const confirmDelete = () => {
    if (!deleting) return
    const id = deleting.id
    start(async () => {
      const res = await deleteLedgerEntry(id)
      setDeleting(null)
      if (!res.success) setError(res.error)
    })
  }

  const editRow = editing && editing !== 'new' ? editing : null
  const isDebit = (r: LedgerRow) => Number(r.debit) > 0

  const rowActions = (r: LedgerRow) => (
    <div className="flex items-center gap-4 text-sm font-semibold">
      <button onClick={() => setEditing(r)} className="text-gray-700 hover:text-gray-900 py-1">Edit</button>
      <button onClick={() => setDeleting(r)} className="text-red-600 hover:text-red-700 py-1">Delete</button>
    </div>
  )

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-4">
        <label className="block">
          <span className="block text-xs text-gray-500 mb-1">Account</span>
          <select
            value={accountId}
            onChange={(e) => router.push(url({ account: e.target.value }))}
            className="w-full px-3 py-3 rounded-xl border border-[#E5E7EB] bg-white text-black text-sm focus:ring-1 focus:ring-[#131924] focus:outline-none"
          >
            <option value="">Select an account</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}{a.status !== 'Active' ? ` (${a.status})` : ''}
              </option>
            ))}
          </select>
        </label>

        {accountId && (
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-sm font-semibold text-gray-900">Edit mode</div>
              <div className="text-xs text-gray-500">
                {unlocked ? 'Changes are saved immediately and logged.' : 'Turn on to add, change or delete entries.'}
              </div>
            </div>
            <div className="flex items-center gap-3">
              {unlocked && (
                <button
                  onClick={() => setEditing('new')}
                  className="bg-[#131924] text-white text-sm font-semibold px-4 min-h-[38px] rounded-lg hover:bg-gray-800 active:scale-[0.97] transition-all"
                >
                  Add entry
                </button>
              )}
              <button
                type="button"
                role="switch"
                aria-checked={unlocked}
                onClick={() => setUnlocked((v) => !v)}
                className={`relative shrink-0 w-12 h-7 rounded-full transition-colors ${unlocked ? 'bg-[#131924]' : 'bg-gray-300'}`}
              >
                <span className={`absolute top-0.5 left-0.5 w-6 h-6 bg-white rounded-full shadow transition-transform ${unlocked ? 'translate-x-5' : ''}`} />
              </button>
            </div>
          </div>
        )}
      </div>

      {filter}

      {!accountId ? (
        <div className="bg-white rounded-2xl border border-[#E5E7EB] py-12 text-center">
          <p className="text-sm font-semibold text-gray-700">Pick an account</p>
          <p className="text-xs text-gray-400 mt-1">Its ledger entries will show here.</p>
        </div>
      ) : rows.length === 0 ? (
        <div className="bg-white rounded-2xl border border-[#E5E7EB] py-12 text-center">
          <p className="text-sm font-semibold text-gray-700">No entries found</p>
          <p className="text-xs text-gray-400 mt-1">
            {from || to ? 'Nothing matches these dates.' : 'This account has no ledger entries.'}
          </p>
        </div>
      ) : (
        <>
          {/* Phone: list */}
          <div className="md:hidden bg-white rounded-2xl border border-[#E5E7EB] divide-y divide-[#EEF0F2] overflow-hidden">
            {rows.map((r) => (
              <div key={r.id} className="px-4 py-3.5">
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <div className="text-[15px] font-semibold text-gray-900 tnum">{fmtDate(r.entry_date)}</div>
                    <div className="text-sm text-gray-600 mt-0.5 break-words">
                      {r.detail || <span className="text-gray-300">No detail</span>}
                    </div>
                    {r.reference && <div className="text-xs text-gray-400 mt-0.5 break-words">{r.reference}</div>}
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-[15px] font-semibold text-gray-900 tnum">
                      {money(isDebit(r) ? r.debit : r.credit)}
                    </div>
                    <div className="text-xs text-gray-400 mt-0.5">{isDebit(r) ? 'Debit' : 'Credit'}</div>
                    <div className="text-xs text-gray-400 tnum">Page {r.page_no}</div>
                  </div>
                </div>
                {(unlocked || r.source_page_id) && (
                  <div className="flex items-center justify-between mt-2">
                    <span className="text-xs text-gray-400">{r.source_page_id ? 'From page transfer' : ''}</span>
                    {unlocked && rowActions(r)}
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* Desktop: table */}
          <div className="hidden md:block bg-white rounded-2xl border border-[#E5E7EB] overflow-hidden">
            <table className="w-full text-sm">
              <thead className="text-xs text-gray-400">
                <tr className="border-b border-[#EEF0F2]">
                  <th className="text-left font-medium px-4 py-3">Date</th>
                  <th className="text-left font-medium px-4 py-3">Detail</th>
                  <th className="text-right font-medium px-4 py-3">Debit</th>
                  <th className="text-right font-medium px-4 py-3">Credit</th>
                  <th className="text-right font-medium px-4 py-3">Page</th>
                  {unlocked && <th className="w-32" />}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF0F2]">
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-3 whitespace-nowrap font-semibold text-gray-900 tnum">{fmtDate(r.entry_date)}</td>
                    <td className="px-4 py-3 min-w-[180px]">
                      <div className="text-gray-700">{r.detail}</div>
                      {r.reference && <div className="text-xs text-gray-400">{r.reference}</div>}
                      {r.source_page_id && <div className="text-xs text-gray-400">From page transfer</div>}
                    </td>
                    <td className="px-4 py-3 text-right tnum text-gray-900">{isDebit(r) ? money(r.debit) : ''}</td>
                    <td className="px-4 py-3 text-right tnum text-gray-900">{Number(r.credit) > 0 ? money(r.credit) : ''}</td>
                    <td className="px-4 py-3 text-right text-xs text-gray-400 tnum whitespace-nowrap">{r.page_no}</td>
                    {unlocked && <td className="px-4 py-3 text-right">{rowActions(r)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {accountId && (page > 0 || hasMore) && (
        <div className="flex items-center justify-between gap-3 text-sm font-semibold">
          {page > 0 ? (
            <Link href={url({ account: accountId, page: page - 1 })} className="text-gray-700 hover:text-gray-900 py-2">Newer</Link>
          ) : <span />}
          <span className="text-xs font-normal text-gray-400">Page {page + 1}</span>
          {hasMore ? (
            <Link href={url({ account: accountId, page: page + 1 })} className="text-gray-700 hover:text-gray-900 py-2">Older</Link>
          ) : <span />}
        </div>
      )}

      {editing && (
        <div className="fixed inset-0 z-50 bg-[#131924]/40 backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4">
          <form
            key={editRow?.id ?? 'new'}
            onSubmit={submit}
            className="bg-white rounded-t-3xl sm:rounded-2xl w-full sm:max-w-md border border-[#E5E7EB] max-h-[92vh] flex flex-col"
          >
            <div className="p-5 border-b border-[#EEF0F2] shrink-0">
              <h2 className="text-lg font-bold text-[#131924]">{editRow ? 'Edit entry' : 'Add entry'}</h2>
            </div>
            <div className="p-5 flex flex-col gap-3 overflow-y-auto">
              {editRow?.source_page_id && (
                <p className="text-xs text-gray-500">
                  This row came from a page transfer. If that page is reopened and transferred again, this edit is replaced by the page&apos;s data.
                </p>
              )}
              <Field label="Account">
                <select name="account_id" defaultValue={editRow?.account_id ?? accountId} required className={inputCls}>
                  {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Type">
                  <select name="type" defaultValue={editRow && Number(editRow.credit) > 0 ? 'Credit' : 'Debit'} className={inputCls}>
                    <option>Debit</option>
                    <option>Credit</option>
                  </select>
                </Field>
                <Field label="Amount">
                  <input
                    name="amount" type="number" inputMode="decimal" step="0.01" min="0.01" required
                    defaultValue={editRow ? (Number(editRow.debit) > 0 ? Number(editRow.debit) : Number(editRow.credit)) : ''}
                    className={inputCls}
                  />
                </Field>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Date">
                  <input name="entry_date" type="date" required defaultValue={editRow?.entry_date ?? new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Karachi' })} className={inputCls} />
                </Field>
                <Field label="Page no.">
                  <input name="page_no" defaultValue={editRow?.page_no ?? ''} placeholder="MANUAL" className={inputCls} />
                </Field>
              </div>
              <Field label="Detail"><input name="detail" defaultValue={editRow?.detail ?? ''} className={inputCls} /></Field>
              <Field label="Reference"><input name="reference" defaultValue={editRow?.reference ?? ''} className={inputCls} /></Field>
            </div>
            <div className="p-5 pt-4 flex gap-3 shrink-0 border-t border-[#EEF0F2] pb-[max(1.25rem,env(safe-area-inset-bottom))]">
              <button type="button" onClick={() => setEditing(null)} disabled={pending} className="flex-1 px-4 py-3 rounded-xl font-semibold text-gray-600 border border-[#E5E7EB] hover:bg-gray-50 disabled:opacity-50">
                Cancel
              </button>
              <button type="submit" disabled={pending} className="flex-1 flex items-center justify-center gap-2 px-4 py-3 rounded-xl font-semibold text-white bg-[#131924] hover:bg-gray-800 disabled:opacity-50">
                {pending && <Loader2 size={16} className="animate-spin" />} Save
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmModal
        isOpen={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        onConfirm={confirmDelete}
        isLoading={pending}
        isDestructive
        title="Delete ledger entry"
        confirmText="Delete entry"
        description={deleting ? `Delete ${isDebit(deleting) ? 'debit ' + money(deleting.debit) : 'credit ' + money(deleting.credit)} dated ${fmtDate(deleting.entry_date)}? The full row is kept in the audit log.` : ''}
      />
      <AlertModal isOpen={Boolean(error)} onClose={() => setError(null)} title="Could not save" message={error ?? ''} />
    </div>
  )
}

const inputCls =
  'w-full min-w-0 px-3 py-3 rounded-xl border border-[#E5E7EB] bg-white text-black text-sm focus:ring-1 focus:ring-[#131924] focus:outline-none'

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="block text-xs text-gray-500 mb-1">{label}</span>
      {children}
    </label>
  )
}
