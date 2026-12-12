import type { ReactNode } from 'react'
import Link from 'next/link'
import { createAdminClient } from '@/utils/supabase/admin'
import { getAdminUser } from '@/utils/admin-session'
import UnlockForm from './UnlockForm'
import ReopenPanel, { type PageRow } from './ReopenPanel'
import LedgerEditor, { type LedgerRow } from './LedgerEditor'
import DangerZone from './DangerZone'
import DateFilter from './DateFilter'
import { lockAdmin } from './actions'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Admin', robots: { index: false, follow: false } }

const TABS = [
  { id: 'reopen', label: 'Reopen' },
  { id: 'ledger', label: 'Ledger' },
  { id: 'log', label: 'Audit log' },
  { id: 'danger', label: 'Danger' },
] as const

const PAGE_SIZE = 50
const isDate = (s?: string) => Boolean(s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)))

const isDestructive = (a: string) => a.includes('delete') || a.includes('wipe') || a.includes('failed')

type Search = { tab?: string; type?: string; account?: string; page?: string; from?: string; to?: string }

export default async function AdminPage({ searchParams }: { searchParams: Promise<Search> }) {
  const admin = await getAdminUser()
  if (!admin) return <UnlockForm />

  const sp = await searchParams
  const tab = (TABS.find((t) => t.id === sp.tab) ?? TABS[0]).id
  const db = createAdminClient()

  let from = isDate(sp.from) ? sp.from! : ''
  let to = isDate(sp.to) ? sp.to! : ''
  if (from && to && from > to) [from, to] = [to, from]

  let body: ReactNode = null

  if (tab === 'reopen') {
    const type = sp.type === 'daybook' ? 'daybook' : 'daily'
    const pageTable = type === 'daybook' ? 'daybook_pages' : 'daily_pages'
    const args: Record<string, unknown> = { p_page_table: pageTable, p_limit: 100 }
    if (from) args.p_from = from
    if (to) args.p_to = to
    const { data, error } = await db.rpc('admin_list_pages', args)
    const dq = `${from ? `&from=${from}` : ''}${to ? `&to=${to}` : ''}`
    body = (
      <div className="flex flex-col gap-4">
        <div className="flex gap-5 text-sm font-semibold">
          {(['daily', 'daybook'] as const).map((t) => (
            <Link
              key={t}
              href={`?tab=reopen&type=${t}${dq}`}
              className={t === type ? 'text-gray-900' : 'text-gray-400 hover:text-gray-700'}
            >
              {t === 'daily' ? 'Entry book' : 'Daybook'}
            </Link>
          ))}
        </div>
        <DateFilter hidden={{ tab: 'reopen', type }} from={from} to={to} clearHref={`?tab=reopen&type=${type}`} />
        {error && <p className="text-sm text-red-600 font-medium">{error.message}</p>}
        <ReopenPanel pageTable={pageTable} pages={(data ?? []) as PageRow[]} filtered={Boolean(from || to)} />
      </div>
    )
  } else if (tab === 'ledger') {
    const accountId = sp.account ?? ''
    const pageNo = Math.max(0, parseInt(sp.page ?? '0', 10) || 0)
    const { data: accounts } = await db.from('accounts').select('id, name, status').order('name')
    let rows: LedgerRow[] = []
    let hasMore = false
    if (accountId) {
      const start = pageNo * PAGE_SIZE
      let query = db
        .from('ledger_entries')
        .select('id, account_id, debit, credit, page_no, detail, reference, entry_date, source_page_id')
        .eq('account_id', accountId)
      if (from) query = query.gte('entry_date', from)
      if (to) query = query.lte('entry_date', to)
      const { data } = await query
        .order('entry_date', { ascending: false })
        .order('created_at', { ascending: false })
        .range(start, start + PAGE_SIZE) // PAGE_SIZE + 1 rows
      const all = (data ?? []) as LedgerRow[]
      hasMore = all.length > PAGE_SIZE
      rows = all.slice(0, PAGE_SIZE)
    }
    body = (
      <LedgerEditor
        accounts={accounts ?? []}
        accountId={accountId}
        rows={rows}
        page={pageNo}
        hasMore={hasMore}
        from={from}
        to={to}
        filter={
          accountId ? (
            <DateFilter
              hidden={{ tab: 'ledger', account: accountId }}
              from={from}
              to={to}
              clearHref={`?tab=ledger&account=${accountId}`}
            />
          ) : null
        }
      />
    )
  } else if (tab === 'log') {
    const { data } = await db
      .from('admin_audit_log')
      .select('id, created_at, actor, action, details')
      .order('created_at', { ascending: false })
      .limit(100)
    body = (
      <div className="bg-white rounded-2xl border border-[#E5E7EB] divide-y divide-[#EEF0F2] overflow-hidden">
        {(data ?? []).length === 0 && <p className="py-12 text-center text-sm text-gray-500">Nothing logged yet.</p>}
        {(data ?? []).map((r) => (
          <details key={r.id} className="px-4 py-3.5">
            <summary className="cursor-pointer list-none flex items-center justify-between gap-4">
              <span className={`text-sm font-semibold ${isDestructive(r.action) ? 'text-red-600' : 'text-gray-900'}`}>
                {r.action}
              </span>
              <span className="text-xs text-gray-400 tnum">{new Date(r.created_at).toLocaleString('en-GB', { timeZone: 'Asia/Karachi' })}</span>
            </summary>
            <p className="text-xs text-gray-400 mt-2 truncate">{r.actor}</p>
            <pre className="mt-2 text-xs bg-[#F7F8FA] rounded-xl p-3 overflow-x-auto text-gray-700">
              {JSON.stringify(r.details, null, 2)}
            </pre>
          </details>
        ))}
      </div>
    )
  } else {
    body = <DangerZone />
  }

  return (
    <main className="bg-[#F7F8FA] min-h-screen flex flex-col">
      <header className="bg-[#131924] safe-top sticky top-0 z-30">
        <div className="max-w-3xl mx-auto px-4 sm:px-6">
          <div className="h-14 flex items-center justify-between">
            <span className="text-lg font-bold text-white">Admin</span>
            <div className="flex items-center -mr-3">
              <Link href="/" className="px-3 py-2 text-sm font-semibold text-white/70 hover:text-white transition-colors">
                Home
              </Link>
              <form action={lockAdmin}>
                <button className="px-3 py-2 text-sm font-semibold text-white/70 hover:text-white transition-colors">
                  Lock
                </button>
              </form>
            </div>
          </div>
          <nav className="flex gap-6 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {TABS.map((t) => (
              <Link
                key={t.id}
                href={`?tab=${t.id}`}
                className={`whitespace-nowrap py-3 text-sm font-semibold border-b-2 -mb-px transition-colors ${
                  t.id === tab
                    ? 'text-white border-white'
                    : 'text-white/50 border-transparent hover:text-white'
                }`}
              >
                {t.label}
              </Link>
            ))}
          </nav>
        </div>
      </header>

      <div className="flex-1 max-w-3xl mx-auto w-full px-4 sm:px-6 py-6 pb-24">{body}</div>
    </main>
  )
}
