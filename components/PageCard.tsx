import Link from 'next/link'
import type { PageTotals } from '@/utils/page-totals'

const pkr = new Intl.NumberFormat('en-PK')

export default function PageCard({
  href,
  workDate,
  isTransferred,
  totals,
}: {
  href: string
  workDate: string
  isTransferred: boolean
  totals: PageTotals | null
}) {
  const date = new Date(workDate + 'T00:00:00')

  return (
    <Link href={href} className="block group min-w-0">
      <div className="h-full bg-white border border-[#E5E7EB] rounded-2xl shadow-sm overflow-hidden group-hover:border-[#131924] group-hover:shadow-md transition-all">
        <div className="flex items-start justify-between gap-3 px-4 sm:px-5 pt-4 pb-3.5">
          <div>
            <h2 className="text-xl font-bold text-[#131924] tnum">{date.toLocaleDateString('en-GB')}</h2>
            <p className="text-sm text-gray-500 mt-0.5">{date.toLocaleDateString('en-GB', { weekday: 'long' })}</p>
          </div>
          <span
            className={`shrink-0 px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
              isTransferred ? 'bg-green-50 text-green-700 border-green-100' : 'bg-amber-50 text-amber-700 border-amber-100'
            }`}
          >
            {isTransferred ? 'Transferred' : 'Pending'}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-3 px-4 sm:px-5 py-3.5 border-t border-gray-100 bg-gray-50/60">
          <div className="min-w-0">
            <p className="text-xs text-gray-500">Debit</p>
            <p className="text-lg font-bold text-[#B91C1C] tnum break-words">{totals ? pkr.format(totals.debit) : '—'}</p>
          </div>
          <div className="min-w-0">
            <p className="text-xs text-gray-500">Credit</p>
            <p className="text-lg font-bold text-[#15803D] tnum break-words">{totals ? pkr.format(totals.credit) : '—'}</p>
          </div>
        </div>
      </div>
    </Link>
  )
}
