'use client'

import { useState, type ReactNode } from 'react'
import Link from 'next/link'
import { ChevronDown, Search, X, ChevronRight, Users, Folder, ArrowUpDown } from 'lucide-react'

interface DashboardClientProps {
  initialaccounts: any[]
  folders?: any[] // Made optional
  stats?: { // Made optional
    activeCount: number
    closedCount: number
    netBalance: number
    balanceLabel: string
  }
  isFolderView?: boolean // NEW: Tells the client it's rendering inside a folder
  yearFilter?: ReactNode // the year picker card
}

export default function DashboardClient({ initialaccounts, folders = [], stats, isFolderView = false, yearFilter }: DashboardClientProps) {
  const [searchQuery, setSearchQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState('Active')
  const [balanceFilter, setBalanceFilter] = useState<'all' | 'debit' | 'credit' | 'settled'>('all')
  const [sortBy, setSortBy] = useState<'name' | 'debit_desc' | 'credit_desc'>('name')

  const folderActiveAccounts = isFolderView
    ? initialaccounts.filter((a) => a.status === 'Active')
    : []
  const folderAccountCount = folderActiveAccounts.length
  const folderNetBalance = folderActiveAccounts.reduce(
    (sum, a) => sum + (Number(a.balance) || 0),
    0
  )
  const folderTotalDebit = folderActiveAccounts.reduce(
    (sum, a) => sum + (Number(a.balance) > 0 ? Number(a.balance) : 0),
    0
  )
  const pkrFormatter = new Intl.NumberFormat('en-PK')

  // Filter the accounts based on search query and tab status.
  // Applied in folder view too — folder view has no Active/Closed toggle so it
  // stays on the 'Active' default, meaning a closed account drops out of its
  // folder's listing the same way it drops out of the home screen's Active list.
  const filteredaccounts = initialaccounts.filter((account) => {
    if (account.status !== statusFilter) return false
    
    if (isFolderView) {
      const bal = Number(account.balance) || 0
      if (balanceFilter === 'debit' && bal <= 0) return false
      if (balanceFilter === 'credit' && bal >= 0) return false
      if (balanceFilter === 'settled' && bal !== 0) return false
    }

    if (searchQuery === '') return true

    const query = searchQuery.toLowerCase()
    const nameMatch = account.name.toLowerCase().includes(query)
    const areaMatch = (account.area || '').toLowerCase().includes(query)
    const phoneMatch = (account.phone || '').toLowerCase().includes(query)
    const refMatch = (account.reference_person || '').toLowerCase().includes(query)
    const fatherMatch = (account.father_name || '').toLowerCase().includes(query)

    return nameMatch || areaMatch || phoneMatch || refMatch || fatherMatch
  })

  const displayAccounts = isFolderView
    ? [...filteredaccounts].sort((a, b) => {
        if (sortBy === 'debit_desc') {
          return (Number(b.balance) || 0) - (Number(a.balance) || 0)
        }
        if (sortBy === 'credit_desc') {
          return (Number(a.balance) || 0) - (Number(b.balance) || 0)
        }
        return String(a.name).localeCompare(String(b.name))
      })
    : statusFilter === 'Closed'
      ? filteredaccounts
      : searchQuery !== ''
        ? filteredaccounts // Bypasses folder restriction when searching
        : filteredaccounts.filter(a => !a.folder_id)

  const filteredFolders = folders.filter(folder => 
    searchQuery === '' || folder.name.toLowerCase().includes(searchQuery.toLowerCase())
  )

  // Folders only make sense on the Active tab — they aren't accounts, so they don't belong in the Closed list
  const shouldShowFolders = !isFolderView && statusFilter === 'Active' && filteredFolders.length > 0

  return (
    <>
      {/* Interactive Stats Row - ONLY SHOW IF NOT IN FOLDER VIEW */}
      {!isFolderView && stats && (
        <div className="flex flex-wrap gap-3 mb-6">
          {/* Active / Closed switch: stretches to the same height as the other cards */}
          <div className="flex shrink-0 gap-1 rounded-2xl border border-[#E5E7EB] bg-white p-1.5 shadow-sm">
            {([
              ['Active', stats.activeCount],
              ['Closed', stats.closedCount],
            ] as const).map(([status, count]) => {
              const selected = statusFilter === status
              return (
                <button
                  key={status}
                  type="button"
                  onClick={() => setStatusFilter(status)}
                  aria-pressed={selected}
                  className={`flex min-w-[64px] cursor-pointer flex-col items-center justify-center rounded-xl px-3 transition-colors sm:min-w-[76px] ${
                    !selected
                      ? 'text-gray-500 hover:bg-gray-50'
                      : status === 'Active'
                      ? 'bg-green-50 text-[#16A34A] ring-1 ring-inset ring-[#16A34A]'
                      : 'bg-gray-100 text-gray-700 ring-1 ring-inset ring-[#6B7280]'
                  }`}
                >
                  <span className="text-lg sm:text-xl font-bold tnum text-gray-900">{count}</span>
                  <span className="text-xs font-medium mt-1">{status}</span>
                </button>
              )
            })}
          </div>
          
          <Link 
            href="/history?source=ledger"
            className="bg-white rounded-2xl p-4 sm:p-5 border border-[#E5E7EB] hover:border-[#131924] shadow-sm flex-1 min-w-0 text-center transition-all cursor-pointer block"
          >
            <p className={`text-base sm:text-lg font-bold truncate tnum ${
              stats.netBalance > 0 
                ? 'text-[#DC2626]' 
                : stats.netBalance < 0 
                ? 'text-[#16A34A]' 
                : 'text-gray-900'
            }`}>
              {stats.balanceLabel}
            </p>
            <p className="text-[11px] sm:text-xs text-gray-500 font-medium mt-1">Outstanding</p>
          </Link>

          {/* Year card: its own full-width row on phones, 4th card in the row on desktop */}
          {yearFilter && <div className="order-first flex w-full sm:order-last sm:w-auto">{yearFilter}</div>}
        </div>
      )}

      {/* Folder view top summary bar: metrics on left, compact year dropdown on right */}
      {isFolderView && (
        <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5E7EB] bg-white px-3 py-2 text-xs sm:text-sm font-semibold text-gray-800 shadow-sm tnum">
              <Users size={14} className="text-gray-400 shrink-0" />
              {folderAccountCount} {folderAccountCount === 1 ? 'account' : 'accounts'}
            </span>
            <span
              className={`inline-flex items-center gap-1.5 rounded-xl border bg-white px-3 py-2 text-xs sm:text-sm font-bold shadow-sm tnum ${
                folderNetBalance > 0
                  ? 'border-red-200 text-[#DC2626]'
                  : folderNetBalance < 0
                  ? 'border-green-200 text-[#16A34A]'
                  : 'border-[#E5E7EB] text-gray-700'
              }`}
              title={`Total positive debit balances: ${pkrFormatter.format(Math.round(folderTotalDebit))}`}
            >
              {folderNetBalance === 0
                ? 'Balance: Settled'
                : folderNetBalance > 0
                ? `Total Debit ${pkrFormatter.format(Math.round(folderNetBalance))}`
                : `Total Credit ${pkrFormatter.format(Math.round(Math.abs(folderNetBalance)))}`}
            </span>
          </div>
          {yearFilter && <div className="shrink-0">{yearFilter}</div>}
        </div>
      )}

      {/* Search & Folder Toolbar */}
      <div className={isFolderView ? 'bg-white rounded-2xl border border-[#E5E7EB] shadow-sm p-3 mb-4' : 'mb-6'}>
        <div className={isFolderView ? 'flex flex-col sm:flex-row gap-2.5' : ''}>
          <div className="relative flex-1">
            <Search size={17} strokeWidth={2} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#9CA3AF] pointer-events-none" />
            <input
              type="text"
              placeholder="Search name, area, phone..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className={`w-full pl-10 pr-10 rounded-xl focus:outline-none focus:ring-1 focus:ring-[#131924] text-sm ${isFolderView ? 'bg-[#F7F8FA] py-2.5' : 'bg-white border border-[#E5E7EB] py-3'}`}
            />
            {searchQuery !== '' && (
              <button
                onClick={() => setSearchQuery('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-[#9CA3AF] hover:text-[#131924] transition-colors"
                title="Clear search"
              >
                <X size={16} strokeWidth={2} />
              </button>
            )}
          </div>

          {isFolderView && (
            <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center sm:shrink-0">
              <div className="relative flex min-w-0 items-center">
                <select
                aria-label="Filter by balance"
                value={balanceFilter}
                onChange={(e) => setBalanceFilter(e.target.value as 'all' | 'debit' | 'credit' | 'settled')}
                className="appearance-none w-full min-w-0 bg-[#F7F8FA] border border-[#E5E7EB] text-gray-800 text-xs sm:text-sm font-semibold rounded-xl pl-3 pr-8 py-2.5 focus:outline-none focus:ring-1 focus:ring-[#131924] cursor-pointer"
              >
                <option value="all">All balances</option>
                <option value="debit">Debit only</option>
                <option value="credit">Credit only</option>
                <option value="settled">Settled</option>
              </select>
                <ChevronDown size={14} className="absolute right-3 text-gray-400 pointer-events-none" />
              </div>

              <div className="relative flex min-w-0 items-center">
                <ArrowUpDown size={14} className="absolute left-3 text-gray-400 pointer-events-none" />
                <select
                  aria-label="Sort accounts"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as 'name' | 'debit_desc' | 'credit_desc')}
                  className="appearance-none w-full min-w-0 bg-[#F7F8FA] border border-[#E5E7EB] text-gray-800 text-xs sm:text-sm font-semibold rounded-xl pl-8 pr-8 py-2.5 focus:outline-none focus:ring-1 focus:ring-[#131924] cursor-pointer"
                >
                  <option value="name">Name A–Z</option>
                  <option value="debit_desc">Highest Debit</option>
                  <option value="credit_desc">Highest Credit</option>
                </select>
                <ChevronDown size={14} className="absolute right-3 text-gray-400 pointer-events-none" />
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Main Grid for Folders and Accounts */}
      {!isFolderView && !shouldShowFolders && displayAccounts.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-20 px-4 text-center text-[#6B7280]">
          <div className="w-14 h-14 rounded-2xl bg-white border border-[#E5E7EB] flex items-center justify-center mb-4">
            <Users size={24} strokeWidth={1.75} />
          </div>
          <p className="text-base font-medium text-gray-700">
            {searchQuery !== '' ? 'No matches found' : `No ${statusFilter.toLowerCase()} accounts or folders yet`}
          </p>
          <p className="text-sm text-gray-400 mt-1">
            {searchQuery !== '' ? 'Try a different search term.' : 'Items you add will show up here.'}
          </p>
        </div>
      ) : isFolderView && displayAccounts.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-16 px-4 text-center text-[#6B7280]">
          <div className="w-14 h-14 rounded-2xl bg-white border border-[#E5E7EB] flex items-center justify-center mb-4">
            <Folder size={24} strokeWidth={1.75} />
          </div>
          {folderAccountCount === 0 ? (
            <>
              <p className="text-base font-medium text-gray-700">Folder is empty</p>
              <p className="text-sm text-gray-400 mt-1">Move an account here by editing it.</p>
            </>
          ) : (
            <>
              <p className="text-base font-medium text-gray-700">No matching accounts</p>
              <p className="text-sm text-gray-400 mt-1">Try adjusting your search or balance filter.</p>
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('')
                  setBalanceFilter('all')
                }}
                className="mt-3 px-3.5 py-1.5 rounded-xl border border-[#E5E7EB] bg-white text-xs font-semibold text-[#131924] hover:border-[#131924] transition-colors"
              >
                Clear filters
              </button>
            </>
          )}
        </div>
      ) : (
        <>
          {/* Folders Grid - separate section so folder cards never stretch account cards (or vice versa) */}
          {shouldShowFolders && (
            <div className="grid gap-4 grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 mb-6">
              {filteredFolders.map(folder => (
                <Link href={`/folder/${folder.id}`} key={folder.id} className="block group">
                  <div className="p-5 bg-white border border-[#E5E7EB] rounded-xl shadow-sm group-hover:border-[#131924] group-hover:shadow-md transition-all h-full flex flex-col justify-between gap-4">
                    <div className="flex items-start gap-3">
                      <div className="p-3 bg-white rounded-lg shadow-sm border border-[#E5E7EB]">
                        <Folder size={24} className="text-[#131924]" />
                      </div>
                      <div className="min-w-0">
                        <h2 className="font-bold text-lg text-gray-800 line-clamp-2">{folder.name}</h2>
                        <p className="text-xs text-gray-500 font-medium mt-0.5">{folder.accountCount} Accounts</p>
                      </div>
                    </div>
                    
                    <div className="flex flex-col gap-1 text-xs font-semibold pt-3 border-t border-gray-200">
                      <span className="text-[#16A34A]">Credit {new Intl.NumberFormat('en-PK').format(folder.totalCredit)}</span>
                      <span className="text-[#DC2626]">Debit {new Intl.NumberFormat('en-PK').format(folder.totalDebit)}</span>
                    </div>
                  </div>
                </Link>
              ))}
            </div>
          )}

          {/* Divider - only shown when there are folders above */}
          {shouldShowFolders && (
            <hr className="border-t border-[#E5E7EB] mb-6" />
          )}

          {/* Accounts Grid */}
          <div className="grid gap-4 grid-cols-1 sm:grid-cols-2 xl:grid-cols-3">
            {(() => {
              const pkrFormatter = new Intl.NumberFormat('en-PK')
              
              return displayAccounts.map((account) => {
                const bal = account.balance || 0
                const formattedBal = pkrFormatter.format(Math.abs(bal))
                
                return (
                  <Link href={`/account/${account.id}`} key={account.id} className="block group">
                    <div className="p-5 bg-white border border-[#E5E7EB] rounded-xl shadow-sm group-hover:border-[#131924] group-hover:shadow-md transition-all h-full flex flex-col justify-between gap-4">
                      
                      {/* Top: Name & Balance */}
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <h2 className="font-bold text-lg text-gray-800 line-clamp-2">{account.name}</h2>
                          {account.father_name && (
                            <p className="text-xs text-gray-500 mt-0.5 flex items-center gap-1 truncate">
                              S/O {account.father_name}
                            </p>
                          )}
                        </div>

                        {/* Balance Badge */}
                        <div className="text-right shrink-0">
                          <span className={`inline-block px-2.5 py-1 rounded-lg text-xs font-bold tnum ${
                            bal > 0 
                              ? 'bg-red-50 text-[#DC2626]' 
                              : bal < 0 
                              ? 'bg-green-50 text-[#16A34A]' 
                              : 'bg-gray-100 text-gray-700'
                          }`}>
                            {bal === 0 ? 'Settled' : bal > 0 ? `Debit ${formattedBal}` : `Credit ${formattedBal}`}
                          </span>
                        </div>
                      </div>

                      {/* Bottom: Location & Phone info */}
                      <div className="flex items-center justify-between text-xs text-gray-500 pt-2 border-t border-gray-100">
                        <div className="flex items-center gap-3 truncate">
                          {account.area && <span className="truncate">{account.area}</span>}
                          {account.phone && <span className="truncate tnum">{account.phone}</span>}
                        </div>
                        <ChevronRight size={16} strokeWidth={2} className="text-gray-300 group-hover:text-[#131924] transition-colors shrink-0 ml-auto pl-2 box-content" />
                      </div>

                    </div>
                  </Link>
                )
              })
            })()}
          </div>
        </>
      )}
    </>
  )
}