import { createClient } from '@/utils/supabase/server'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import LedgerClient from './LedgerClient'
import { isAccountSettled } from '@/utils/account'
import DeleteAccountButton from './DeleteAccountButton'
import RestoreAccountButton from '@/app/deleted-accounts/RestoreAccountButton'
import { ArrowLeft, User, Phone, MapPin, Handshake, Pencil, IdCard, Wheat, StickyNote } from 'lucide-react'
import BackButton from '@/components/BackButton'
import ToggleStatusButton from './ToggleStatusButton'
import DateRangeFilter from '@/components/DateRangeFilter'
import LedgerPrintButton from '@/components/LedgerPrintButton'
import AccountDocumentsSection from '@/components/AccountDocumentsSection'
import { getYearFilter } from '@/utils/year-filter'
import { fiscalYearLabel } from '@/utils/fiscal'
import YearFilter from '@/components/YearFilter'

export default async function AccountLedger({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ from?: string; to?: string; page?: string; q?: string; type?: string; all?: string }>
}) {
  const { id } = await params
  const { from: rawFrom, to: rawTo, page = '1', q = '', type: rawType = 'All', all } = await searchParams
  const showAll = all === '1' // used for printing the whole ledger
  const supabase = await createClient()

  // Selected financial year(s) from the cookie (null = All time)
  const { years, carry, startMonth, label: yearLabel } = await getYearFilter()

  const currentPage = showAll ? 1 : Math.max(1, parseInt(page, 10) || 1)
  const validType = rawType === 'All' || rawType === 'Debit' || rawType === 'Credit' ? rawType : 'All'
  const datePattern = /^\d{4}-\d{2}-\d{2}$/
  let from = rawFrom && datePattern.test(rawFrom) ? rawFrom : undefined
  let to = rawTo && datePattern.test(rawTo) ? rawTo : undefined
  if (from && to && from > to) {
    ;[from, to] = [to, from]
  }
  const hasDateRange = Boolean(from || to)

  // Pagination & Search calculations
  const PAGE_SIZE = 100
  const pageOffset = (currentPage - 1) * PAGE_SIZE

  // FIX: Build parameters object dynamically to strip out nulls
  const rpcParams: any = {
    p_account_id: id,
    p_limit: PAGE_SIZE + 1,
    p_offset: pageOffset,
    p_type: validType
  }
  if (from) rpcParams.p_from_date = from
  if (to) rpcParams.p_to_date = to
  if (q.trim()) rpcParams.p_search = q.trim().replace(/[\\%_]/g, '\\$&') // escape LIKE wildcards
  if (years) rpcParams.p_years = years
  if (years && carry) rpcParams.p_carry = true

  // Supabase returns at most 1000 rows per request, so "all" is loaded in chunks
  const fetchEntries = async () => {
    if (!showAll) return supabase.rpc('get_ledger_with_balances', rpcParams)
    const rows: any[] = []
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await supabase.rpc('get_ledger_with_balances', {
        ...rpcParams, p_limit: 1000, p_offset: offset,
      })
      if (error) return { data: null, error }
      rows.push(...data)
      if (data.length < 1000) return { data: rows, error: null }
    }
  }

  // Count ALL entries for this account (not affected by year/date filters)
  const countFor = (table: string) =>
    supabase
      .from(table)
      .select('id', { count: 'exact', head: true })
      .eq('account_id', id)

  const [
    { data: account, error: accountError },
    ledgerRes,
    dailyRes,
    daybookRes,
    { data: rawEntries, error: entriesError },
    { data: latestBalanceRows, error: latestBalanceError },
    { data: openingRaw, error: openingError },
    overallBalanceRes,
  ] = await Promise.all([
    supabase.from('accounts').select('*').eq('id', id).single(),
    countFor('ledger_entries'),
    countFor('daily_entries'),
    countFor('daybook_entries'),
    fetchEntries(),
    supabase.rpc('get_ledger_with_balances', {
      p_account_id: id,
      p_limit: 1,
      p_offset: 0,
      p_type: 'All',
      ...(years ? { p_years: years } : {}),
      ...(years && carry ? { p_carry: true } : {}),
    }),
    supabase.rpc('get_account_opening_balance', {
      p_account_id: id,
      ...(years ? { p_years: years } : {}),
      ...(years && carry ? { p_carry: true } : {}),
    }),
    years
      ? supabase.rpc('get_ledger_with_balances', {
        p_account_id: id,
        p_limit: 1,
        p_offset: 0,
        p_type: 'All',
      })
      : Promise.resolve({ data: null, error: null }),
  ])

  if (accountError || !account) notFound()

  // If any count fails, treat it as "unknown" so we show the strongest warning
  const countsUnknown = Boolean(ledgerRes.error || dailyRes.error || daybookRes.error)
  const entryCounts = {
    ledger: ledgerRes.count ?? 0,
    daily: dailyRes.count ?? 0,
    daybook: daybookRes.count ?? 0,
  }

  const ledgerError = entriesError || latestBalanceError || openingError
  if (ledgerError || !rawEntries) {
    console.error(ledgerError); // Prints to VS Code terminal
    return <div className="p-8 text-red-600">Error loading ledger entries: {ledgerError?.message}</div>
  }

  const hasNextPage = !showAll && rawEntries.length > PAGE_SIZE

  // Convert running_balance to camelCase and cast to Number
  const processedEntries = rawEntries.slice(0, showAll ? undefined : PAGE_SIZE).map((entry: any) => ({
    ...entry,
    runningBalance: Number(entry.running_balance) || 0
  }))

  // Balance for the selected year(s) only; independent of pagination and date range
  // Opening balance (only non-zero when "carry forward" is on for specific years)
  const openingBalance = Number(openingRaw) || 0
  // No entries in the selected year -> the balance is just the opening balance
  const currentBalance =
    latestBalanceRows && latestBalanceRows.length > 0
      ? Number(latestBalanceRows[0].running_balance) || 0
      : openingBalance
  // Show the opening row only on the oldest page of an unfiltered list
  const showOpening = carry && openingBalance !== 0 && !hasNextPage && !q.trim() && validType === 'All' && !hasDateRange
  const openingYear = years ? fiscalYearLabel(Math.min(...years), startMonth) : null

  const overallBalance = years
    ? overallBalanceRes.error
      ? null
      : overallBalanceRes.data && overallBalanceRes.data.length > 0
        ? Number(overallBalanceRes.data[0].running_balance) || 0
        : 0
    : currentBalance

  return (
    <main className="bg-[#F7F8FA] min-h-screen flex flex-col">
      {/* Top Header */}
      <div className="bg-[#131924] w-full safe-top no-print">
        <div className="max-w-5xl mx-auto w-full px-4 sm:px-6 py-5 sm:py-6">

          {/* Row 1: Back + Actions */}
          <div className="flex items-center justify-between mb-6">
            <BackButton
              className="text-white/80 hover:text-white transition-opacity p-1 -ml-1"
              title="Back"
            >
              <ArrowLeft size={22} strokeWidth={2.25} />
            </BackButton>

            <div className="flex items-center gap-2 sm:gap-3">
              <Link
                href={`/account/${account.id}/edit`}
                className="text-white/80 hover:text-white p-2 sm:px-3 sm:py-2 flex items-center justify-center transition-colors rounded-lg hover:bg-white/10"
                title="Edit account"
              >
                <Pencil size={18} strokeWidth={2.25} />
                <span className="hidden md:inline ml-2 text-sm font-medium">Edit</span>
              </Link>
              <div className="w-px h-4 bg-white/20 hidden sm:block" />

              <ToggleStatusButton
                accountId={account.id}
                currentStatus={account.status}
                balance={overallBalance}
              />
              <div className="w-px h-4 bg-white/20" />
              {account.deleted_at ? (
                <RestoreAccountButton accountId={account.id} variant="header" />
              ) : (
                <DeleteAccountButton
                  accountId={account.id}
                  isClosed={account.status === 'Closed'}
                  isSettled={isAccountSettled({ balance: overallBalance })}
                  counts={entryCounts}
                  countsUnknown={countsUnknown}
                />
              )}
            </div>
          </div>

          {/* Row 2: account info (left) + Balance/Add Entry (right) */}
          <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-5">
            <div className="min-w-0">
              <h1 className="text-2xl sm:text-3xl font-bold text-white mb-3 break-words">
                {account.name}
              </h1>
              <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-sm text-white/60">
                {account.father_name && (
                  <p className="flex items-center gap-1.5">
                    <User size={14} strokeWidth={2} /> S/O {account.father_name}
                  </p>
                )}
                {account.phone && (
                  <p className="flex items-center gap-1.5">
                    <Phone size={14} strokeWidth={2} /> {account.phone}
                  </p>
                )}
                {account.area && (
                  <p className="flex items-center gap-1.5">
                    <MapPin size={14} strokeWidth={2} /> {account.area}
                  </p>
                )}
                {account.reference_person && (
                  <p className="flex items-center gap-1.5">
                    <Handshake size={14} strokeWidth={2} /> Ref: {account.reference_person}
                  </p>
                )}
                {account.cnic && (
                  <p className="flex items-center gap-1.5">
                    <IdCard size={14} strokeWidth={2} /> {account.cnic}
                  </p>
                )}
                {account.crop && (
                  <p className="flex items-center gap-1.5">
                    <Wheat size={14} strokeWidth={2} /> {account.crop}
                  </p>
                )}
                {account.note && (
                  <div className="mt-4 flex items-start gap-2.5 text-sm text-white/80 bg-white/10 p-3.5 rounded-xl border border-white/10 w-full max-w-xl">
                    <StickyNote size={18} strokeWidth={2} className="shrink-0 mt-0.5 text-white/60" />
                    <p className="leading-relaxed whitespace-pre-wrap">{account.note}</p>
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-center justify-between sm:justify-end gap-4 shrink-0">
              <div className="text-left sm:text-right">
                <p className="text-white/50 text-[11px] uppercase tracking-wider mb-0.5">
                  Current Balance
                </p>
                <p className={`text-xl sm:text-2xl font-bold tnum whitespace-nowrap ${currentBalance < 0 ? 'text-[#6EE7A8]' : currentBalance > 0 ? 'text-[#FCA5A5]' : 'text-white'
                  }`}>
                  {currentBalance === 0
                    ? '0'
                    : currentBalance > 0
                      ? `Debit ${new Intl.NumberFormat('en-PK').format(currentBalance)}`
                      : `Credit ${new Intl.NumberFormat('en-PK').format(Math.abs(currentBalance))}`}
                </p>
              </div>
            </div>
          </div>

        </div>
      </div>

      {/* Filter + Print toolbar — compact single row, its own light strip */}
      {account.deleted_at && (
        <div className="no-print bg-white border-b border-[#E5E7EB]">
          <div className="max-w-5xl mx-auto w-full px-4 sm:px-6 py-2.5 text-center text-sm text-amber-700">
            This account is deleted. Its entries are kept and the balance is unchanged. Restore it to use it again.
          </div>
        </div>
      )}
      <AccountDocumentsSection accountId={account.id} />
      <div className="no-print bg-white border-b border-[#E5E7EB]">
        <div className="max-w-5xl mx-auto w-full px-4 sm:px-6 py-2.5 flex flex-wrap items-center gap-3">
          <YearFilter selected={years} carry={carry} startMonth={startMonth} />
          <DateRangeFilter initialFrom={from} initialTo={to} />
          <LedgerPrintButton
            printTitle={account.name + ' - Ledger'}
            needsAll={hasNextPage || currentPage > 1}
          />
        </div>
      </div>

      {/* Print-only header (shown only in the printed/PDF output) */}
      <div className="print-only px-4 sm:px-6 pt-6 max-w-5xl mx-auto w-full">
        <h1 className="text-2xl font-extrabold mb-3">Ahmad Din Muhammad Nawaz Commission Shop</h1>
        <h1 className="text-xl font-bold mb-1">{account.name}</h1>
        <p className="text-sm text-gray-600 mb-1">
          {account.area ? `${account.area} · ` : ''}{account.phone || ''}
        </p>
        <p className="text-sm text-gray-600 mb-1">
          {`Financial year: ${yearLabel}`}{hasDateRange ? ` · Period: ${from || 'Start'} to ${to || 'Today'}` : ''}
        </p>
        {(q.trim() || validType !== 'All') && (
          <p className="text-sm text-gray-600 mb-1">
            {`Filtered: ${[
              q.trim() ? `search "${q.trim()}"` : '',
              validType !== 'All' ? `${validType} entries only` : '',
            ].filter(Boolean).join(' · ')}`}
          </p>
        )}
        <p className="text-sm font-bold text-gray-900 mb-4">
          Balance: {currentBalance === 0 ? '0' : currentBalance > 0
            ? `Debit ${new Intl.NumberFormat('en-PK').format(currentBalance)}`
            : `Credit ${new Intl.NumberFormat('en-PK').format(Math.abs(currentBalance))}`}
          {(q.trim() || validType !== 'All') ? ' (account total, not only the rows shown)' : ''}
        </p>
        <p className="text-xs text-gray-400 mb-4">Generated {new Date().toLocaleDateString('en-GB', { timeZone: 'Asia/Karachi' })}</p>
      </div>

      <LedgerClient
        initialEntries={processedEntries}
        currentPage={currentPage}
        hasNextPage={hasNextPage}
        openingBalance={showOpening ? openingBalance : 0}
        openingYear={openingYear}
      />
    </main>
  )
}
