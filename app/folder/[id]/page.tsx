import { createClient } from '@/utils/supabase/server'
import { notFound } from 'next/navigation'
import { ArrowLeft, Folder } from 'lucide-react'
import BackButton from '@/components/BackButton'
import DashboardClient from '@/app/DashboardClient'
import ManageFolderAccounts from '@/components/ManageFolderAccounts'
import DeleteFolderButton from '@/components/DeleteFolderButton'
import EditFolderButton from '@/components/EditFolderButton'
import { getYearFilter } from '@/utils/year-filter'
import YearFilter from '@/components/YearFilter'

// Change this line to accept the Promise:
export default async function FolderPage({ params }: { params: Promise<{ id: string }> }) {
  
  // Add this await:
  const { id } = await params
  
  const supabase = await createClient()
  
  const { years, carry, startMonth } = await getYearFilter()

  // The rest of your code stays exactly the same!
  const { data: folder, error: folderError } = await supabase.from('folders').select('*').eq('id', id).single()

  if (folderError || !folder) notFound()

  // FIX: Omit null parameters to prevent PostgREST crashes
  const rpcParams = years ? { p_years: years, ...(carry ? { p_carry: true } : {}) } : {}

  // Fetch ALL accounts and the aggregated balances simultaneously
  const [
    { data: allAccounts, error: accountsError },
    { data: balances, error: balancesError },
  ] = await Promise.all([
    supabase.from('accounts').select('id, name, father_name, phone, reference_person, folder_id, area, status').is('deleted_at', null).order('name'),
    supabase.rpc('get_account_balances', rpcParams),
  ])

  const queryError = accountsError || balancesError
  if (queryError) {
    return (
      <main className="bg-[#F7F8FA] min-h-screen p-4 sm:p-6 lg:p-8 flex items-center justify-center">
        <div className="max-w-lg w-full bg-red-50 border border-red-200 text-red-700 rounded-2xl p-5 shadow-sm">
          <p className="font-bold text-base mb-1">Failed to load folder data</p>
          <p className="text-sm">{queryError.message}</p>
        </div>
      </main>
    )
  }
  
  // Filter out only the accounts that currently belong to this folder for the main view
  const folderAccounts = allAccounts?.filter(a => a.folder_id === id) || []
  
  const balanceMap: Record<string, number> = {}
  balances?.forEach((b: any) => {
    balanceMap[b.account_id] = Number(b.balance) || 0
  })

  const accountsWithBalance = folderAccounts.map(account => ({
    ...account,
    balance: Math.round((balanceMap[account.id] || 0) * 100) / 100,
  }))

  return (
    <main className="bg-[#F7F8FA] min-h-screen relative pb-28">
      <div className="bg-[#131924] w-full safe-top">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-5 flex items-start justify-between gap-3">
          <div className="flex items-start gap-4 text-white min-w-0 pr-4">
            <BackButton className="hover:text-gray-300 shrink-0 mt-0.5">
              <ArrowLeft size={24} />
            </BackButton>
            <div className="flex items-start gap-2 sm:gap-3 min-w-0">
              <Folder size={24} className="text-white/80 shrink-0 mt-0.5" />
              <h1 className="text-lg sm:text-xl font-bold break-words min-w-0">{folder.name}</h1>
            </div>
          </div>
          
          <div className="flex items-center gap-2 shrink-0">
            <ManageFolderAccounts folderId={folder.id} allAccounts={allAccounts || []} />
            <EditFolderButton folderId={folder.id} currentName={folder.name} />
            <DeleteFolderButton folderId={folder.id} />
          </div>
        </div>
      </div>

      <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 pt-4 pb-6">
        <DashboardClient 
          initialaccounts={accountsWithBalance} 
          isFolderView={true} 
          yearFilter={<YearFilter selected={years} carry={carry} startMonth={startMonth} variant="pill" label="Financial year:" />}
        />
      </div>
    </main>
  )
}
