import { createClient } from '@/utils/supabase/server'
import Link from 'next/link'
import DashboardClient from '@/app/DashboardClient'
import { signOut } from '@/app/actions'
import Image from 'next/image'
import { Settings, ArrowLeft, Trash2 } from 'lucide-react'
import { LogoutButton } from '@/components/LogoutButton'
import CreateActionFab from '@/components/CreateActionFab'
import { getYearFilter } from '@/utils/year-filter'
import YearFilter from '@/components/YearFilter'


export default async function Home() {
  const supabase = await createClient()

  const { years, carry, startMonth } = await getYearFilter()

  // FIX: Don't send explicit nulls to Supabase to prevent type-casting crashes
  const rpcParams = years ? { p_years: years, ...(carry ? { p_carry: true } : {}) } : {}

  // Fetch accounts, folders, and our aggregated balances directly from the database
  const [
    { data: accounts, error: accountsError },
    { data: folders, error: foldersError },
    { data: balances, error: balancesError },
  ] = await Promise.all([
    supabase.from('accounts').select('id, name, father_name, area, phone, reference_person, folder_id, status').is('deleted_at', null).order('name', { ascending: true }),
    supabase.from('folders').select('*').order('name', { ascending: true }),
    supabase.rpc('get_account_balances', rpcParams),
  ])

  const queryError = accountsError || foldersError || balancesError
  if (queryError) {
    return (
      <main className="bg-[#F7F8FA] min-h-screen p-4 sm:p-6 lg:p-8 flex items-center justify-center">
        <div className="max-w-lg w-full bg-red-50 border border-red-200 text-red-700 rounded-2xl p-5 shadow-sm">
          <p className="font-bold text-base mb-1">Failed to load ledger data</p>
          <p className="text-sm">{queryError.message}</p>
        </div>
      </main>
    )
  }

  // Map the pre-calculated balances for quick lookup
  const balanceMap: Record<string, number> = {}
  balances?.forEach((b: any) => {
    balanceMap[b.account_id] = Number(b.balance) || 0
  })

  // Attach balance to each account object
  const accountsWithBalance = accounts?.map(account => {
    const balance = Math.round((balanceMap[account.id] || 0) * 100) / 100
    return {
      ...account,
      balance,
    }
  }) || []

 // Calculate Folder Stats (Debit, Credit, and Account Count)
  // Deleted accounts are hidden from the lists, but their balances still count in the totals.
  const { data: deletedRows } = await supabase.from('accounts').select('id, folder_id, status').not('deleted_at', 'is', null)
  const deletedWithBalance = (deletedRows ?? []).map((d: any) => ({
    ...d,
    isDeleted: true,
    balance: Math.round((balanceMap[d.id] || 0) * 100) / 100,
  }))
  ;(accountsWithBalance as any[]).push(...deletedWithBalance)
  const foldersWithStats = folders?.map(folder => {
    let totalDebit = 0
    let totalCredit = 0
    let accountCount = 0

    accountsWithBalance.forEach(account => {
      // FIX: Only count and sum balances for 'Active' accounts
      if (account.folder_id === folder.id && account.status === 'Active') {
        if (!(account as any).isDeleted) accountCount++
        if (account.balance > 0) totalDebit += account.balance
        if (account.balance < 0) totalCredit += Math.abs(account.balance)
      }
    })

    return {
      ...folder,
      // FIX: Round the final folder totals
      totalDebit: Math.round(totalDebit * 100) / 100, 
      totalCredit: Math.round(totalCredit * 100) / 100,
      accountCount
    }
  }) || []

  // Calculate Dashboard Stats cleanly directly from the accounts array
  const activeCount = accounts?.filter(f => f.status === 'Active').length || 0
  const closedCount = accounts?.filter(f => f.status === 'Closed').length || 0

  let netBalance = 0
  accountsWithBalance.forEach(account => {
    if (account.status === 'Active') {
      netBalance += account.balance
    }
  })

  netBalance = Math.round(netBalance * 100) / 100

  // "Settled" only if every active account is zero, not just when they cancel out
  const allSettled = accountsWithBalance.every(a => a.status !== 'Active' || Math.abs(a.balance) < 0.005)
  const balanceLabel = netBalance === 0
    ? (allSettled ? 'Settled' : '0')
    : new Intl.NumberFormat('en-PK').format(Math.abs(netBalance))

  return (
    <main className="bg-[#F7F8FA] min-h-screen relative pb-28">
      {/* Top Bar */}
      <div className="bg-[#131924] w-full safe-top shadow-md relative z-10">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-5 flex justify-between items-center text-white">
          <div className="flex items-center gap-3 min-w-0">
            <Link href="/" className="text-white/80 hover:text-white transition-colors shrink-0 p-1 -ml-1">
              <ArrowLeft size={22} strokeWidth={2.25} />
            </Link>
            <div className="w-10 h-10 shrink-0 rounded-xl flex items-center justify-center shadow-inner overflow-hidden bg-[#2A313C]">
              <Image
                src="/icon.png"
                alt="App Logo"
                width={40}
                height={40}
                className="object-contain w-full h-full"
              />
            </div>
            <span className="font-bold text-lg tracking-wide truncate">Ledger Book</span>
          </div>

          <div className="flex items-center gap-3 sm:gap-4 shrink-0">
            <Link href="/deleted-accounts" className="text-white/70 hover:text-white transition-colors flex items-center gap-2" title="Deleted Accounts">
              <Trash2 size={20} className="md:hidden" />
              <span className="hidden md:inline text-sm font-medium">Deleted</span>
            </Link>
            <div className="w-px h-5 bg-white/20 hidden sm:block"></div>
            <Link href="/settings" className="text-white/70 hover:text-white transition-colors flex items-center gap-2" title="Settings">
              <Settings size={20} className="md:hidden" />
              <span className="hidden md:inline text-sm font-medium">Settings</span>
            </Link>

            <div className="w-px h-5 bg-white/20 hidden sm:block"></div>

            <form action={signOut}>
              <LogoutButton />
            </form>
          </div>
        </div>
      </div>

      <div className="max-w-5xl mx-auto p-4 sm:p-6 lg:p-8">
        <DashboardClient 
          initialaccounts={accountsWithBalance.filter((a: any) => !a.isDeleted)} 
          folders={foldersWithStats}
          stats={{
            activeCount,
            closedCount,
            netBalance,
            balanceLabel
          }}
          yearFilter={<YearFilter selected={years} carry={carry} startMonth={startMonth} variant="card" />}
        />
      </div>

      <CreateActionFab />
    </main>
  )
}
