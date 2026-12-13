'use client'

import { useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { SubmitButton } from '@/components/SubmitButton'
import { MONTH_NAMES, fiscalYearLabel, fiscalYearRange } from '@/utils/fiscal'

export default function FiscalYearForm({
  initialMonth,
  exampleYear,
  action,
}: {
  initialMonth: number
  exampleYear: number
  action: (formData: FormData) => void
}) {
  const [month, setMonth] = useState(initialMonth)
  const endMonth = month === 1 ? 12 : month - 1

  return (
    <form action={action} className="flex flex-col gap-5">
      <div>
        <p className="mb-2 text-sm font-medium text-gray-700">Financial year starts in</p>
        <input type="hidden" name="startMonth" value={month} />
        <div className="flex h-12 items-center justify-between rounded-xl border border-[#E5E7EB] bg-white">
          <button type="button" aria-label="Previous month" onClick={() => setMonth(month === 1 ? 12 : month - 1)} className="flex h-full w-12 items-center justify-center text-gray-500 hover:text-[#131924]">
            <ChevronLeft size={20} />
          </button>
          <span aria-live="polite" className="text-base font-bold text-[#131924]">{MONTH_NAMES[month - 1]}</span>
          <button type="button" aria-label="Next month" onClick={() => setMonth(month === 12 ? 1 : month + 1)} className="flex h-full w-12 items-center justify-center text-gray-500 hover:text-[#131924]">
            <ChevronRight size={20} />
          </button>
        </div>
      </div>

      <div className="border-t border-[#E5E7EB] pt-4 text-sm">
        <p className="font-bold text-[#131924]">
          {MONTH_NAMES[month - 1]} to {MONTH_NAMES[endMonth - 1]}
        </p>
        <p className="mt-1 text-gray-500">
          For example, <span className="font-semibold text-gray-700">{fiscalYearLabel(exampleYear, month)}</span> covers{' '}
          {fiscalYearRange(exampleYear, month)}.
        </p>
        {month !== 1 && (
          <p className="mt-1 text-xs text-gray-500">A year is named after the calendar year it starts in.</p>
        )}
      </div>

      {month !== initialMonth && (
        <p className="text-xs font-medium text-amber-700">
          Saving will reset the year filter to All time. Balances and reports will use the new year period.
        </p>
      )}

      <SubmitButton>Save Financial Year</SubmitButton>
    </form>
  )
}
