import { createClient } from '@/utils/supabase/server'
import Link from 'next/link'
import { ArrowLeft, Trash2, MapPin, Phone, User, ChevronRight } from 'lucide-react'
import RestoreAccountButton from './RestoreAccountButton'
import PermanentDeleteButton from './PermanentDeleteButton'

const pkr = new Intl.NumberFormat('en-PK')

function formatBalance(balance: number) {
  if (balance === 0) return { text: '0', color: 'text-gray-500' }
  if (balance > 0) return { text: `Debit ${pkr.format(balance)}`, color: 'text-[#DC2626]' }
  return { text: `Credit ${pkr.format(Math.abs(balance))}`, color: 'text-[#16A34A]' }
}

export default async function DeletedAccountsPage() {
  const supabase = await createClient()

  const [{ data: accounts, error: accountsError }, { data: balances, error: balancesError }] =
    await Promise.all([
      supabase
        .from('accounts')
        .select('id, name, father_name, area, phone, status, deleted_at')
        .not('deleted_at', 'is', null)
        .order('deleted_at', { ascending: false }),
      supabase.rpc('get_account_balances', {}),
    ])

  const queryError = accountsError || balancesError
  if (queryError) {
    return (
      <main className="bg-[#F7F8FA] min-h-screen p-4 sm:p-6 lg:p-8 flex items-center justify-center">
        <div className="max-w-lg w-full bg-red-50 border border-red-200 text-red-700 rounded-2xl p-5 shadow-sm">
          <p className="font-bold text-base mb-1">Failed to load deleted accounts</p>
          <p className="text-sm">{queryError.message}</p>
        </div>
      </main>
    )
  }

  const balanceMap: Record<string, number> = {}
  balances?.forEach((b: any) => {
    balanceMap[b.account_id] = Number(b.balance) || 0
  })

  const list = accounts ?? []

  // Accounts with at least one entry (ledger, Entry Book or Day Book) can only be restored.
  const withEntries = new Set<string>()
  if (list.length > 0) {
    const { data: usedIds, error: usedError } = await supabase.rpc('account_ids_with_entries', {
      p_ids: list.map((a: any) => a.id),
    })
    if (usedError) {
      // Fail safe: if we can't tell, treat every account as having entries (no permanent delete button).
      list.forEach((a: any) => withEntries.add(a.id))
    } else {
      ;(usedIds ?? []).forEach((id: string) => withEntries.add(id))
    }
  }

  return (
    <main className="bg-[#F7F8FA] min-h-screen">
      <div className="bg-[#131924] w-full safe-top shadow-md">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-5 flex items-center gap-3 text-white">
          <Link
            href="/ledger"
            className="text-white/80 hover:text-white transition-colors shrink-0 p-1 -ml-1"
            title="Back"
          >
            <ArrowLeft size={22} strokeWidth={2.25} />
          </Link>
          <Trash2 size={22} className="text-white/80 shrink-0" />
          <h1 className="font-bold text-lg sm:text-xl tracking-wide">Deleted Accounts</h1>
        </div>
      </div>

      <div className="max-w-5xl mx-auto p-4 sm:p-6 lg:p-8">
        <p className="text-sm text-gray-500 mb-4">
          Deleted accounts keep all their entries in the Ledger, Entry Book and Day Book, and their
          balances are unchanged. Restore an account to use it again. An account with no entries at
          all can be deleted permanently.
        </p>

        {list.length === 0 ? (
          <div className="bg-white border border-[#E5E7EB] rounded-2xl p-10 text-center text-gray-500">
            No deleted accounts
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {list.map((account: any) => {
              const bal = formatBalance(Math.round((balanceMap[account.id] || 0) * 100) / 100)
              return (
                <div
                  key={account.id}
                  className="bg-white border border-[#E5E7EB] rounded-2xl p-4 sm:p-5 flex items-center justify-between gap-4 shadow-sm"
                >
                  <Link href={`/account/${account.id}`} className="min-w-0 flex-1 group">
                    <div className="flex items-center gap-1.5">
                      <p className="font-bold text-[#131924] truncate">{account.name}</p>
                      <ChevronRight
                        size={16}
                        className="text-gray-400 shrink-0 group-hover:translate-x-0.5 transition-transform"
                      />
                    </div>
                    <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-gray-500 mt-1">
                      {account.father_name && (
                        <span className="flex items-center gap-1">
                          <User size={12} /> S/O {account.father_name}
                        </span>
                      )}
                      {account.area && (
                        <span className="flex items-center gap-1">
                          <MapPin size={12} /> {account.area}
                        </span>
                      )}
                      {account.phone && (
                        <span className="flex items-center gap-1">
                          <Phone size={12} /> {account.phone}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-gray-400 mt-1.5">
                      Deleted {new Date(account.deleted_at).toLocaleDateString('en-GB', { timeZone: 'Asia/Karachi' })}
                      {account.status === 'Closed' ? ' · was Closed' : ''}
                    </p>
                  </Link>
                  <div className="flex items-center gap-4 shrink-0">
                    {bal.text !== '0' && (
                      <p className={`text-sm font-bold tnum whitespace-nowrap ${bal.color}`}>{bal.text}</p>
                    )}
                    <RestoreAccountButton accountId={account.id} />
                    {!withEntries.has(account.id) && (
                      <PermanentDeleteButton accountId={account.id} accountName={account.name} />
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </main>
  )
}
