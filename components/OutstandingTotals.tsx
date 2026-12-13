'use client'

import { useState } from 'react'
import { Eye, EyeOff } from 'lucide-react'

const MASK = '••••••'

export default function OutstandingTotals({
  totalDebit,
  totalCredit,
}: {
  totalDebit: string
  totalCredit: string
}) {
  // Hidden by default every time the page opens, so nobody beside you
  // can read the totals before you decide to reveal them.
  const [visible, setVisible] = useState(false)

  return (
    <div>
      <div className="flex justify-end mb-3">
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-pressed={visible}
          aria-label={visible ? 'Hide totals' : 'Show totals'}
          className="flex items-center gap-2 px-3 py-1.5 rounded-full text-xs sm:text-sm font-semibold text-white/80 hover:text-white bg-white/5 hover:bg-white/10 border border-white/10 transition-colors"
        >
          {visible ? <EyeOff size={16} strokeWidth={2.25} /> : <Eye size={16} strokeWidth={2.25} />}
          {visible ? 'Hide' : 'Show'}
        </button>
      </div>

      {/* Stacked on phones, side by side from md (768px) up */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4">
        <div className="bg-[#2A313C]/50 backdrop-blur-sm rounded-2xl p-5 sm:p-6 border border-white/10 shadow-sm flex flex-col justify-center">
          <p className="text-white/60 text-xs sm:text-sm font-medium uppercase tracking-wider mb-2 sm:mb-3">
            Total Debit
          </p>
          <p className="text-2xl sm:text-3xl md:text-4xl font-bold text-[#FCA5A5] tnum truncate">
            {visible ? totalDebit : MASK}
          </p>
        </div>

        <div className="bg-[#2A313C]/50 backdrop-blur-sm rounded-2xl p-5 sm:p-6 border border-white/10 shadow-sm flex flex-col justify-center">
          <p className="text-white/60 text-xs sm:text-sm font-medium uppercase tracking-wider mb-2 sm:mb-3">
            Total Credit
          </p>
          <p className="text-2xl sm:text-3xl md:text-4xl font-bold text-[#6EE7A8] tnum truncate">
            {visible ? totalCredit : MASK}
          </p>
        </div>
      </div>
    </div>
  )
}
