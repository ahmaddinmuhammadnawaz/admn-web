'use client'

import { useState } from 'react'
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
        <label htmlFor="startMonth" className="block text-sm font-medium text-gray-700 mb-2">
          Financial year starts in
        </label>
        <select
          id="startMonth"
          name="startMonth"
          value={month}
          onChange={(e) => setMonth(Number(e.target.value))}
          className="w-full rounded-xl border border-[#E5E7EB] bg-white px-4 py-3 text-sm font-bold text-gray-900 focus:outline-none focus:ring-1 focus:ring-[#131924]"
        >
          {MONTH_NAMES.map((name, i) => (
            <option key={name} value={i + 1}>
              {name}
            </option>
          ))}
        </select>
      </div>

      <div className="rounded-xl border border-[#E5E7EB] bg-[#F7F8FA] p-4 text-sm">
        <p className="font-bold text-[#131924]">
          Each financial year runs from {MONTH_NAMES[month - 1]} to {MONTH_NAMES[endMonth - 1]}.
        </p>
        <p className="mt-1 text-gray-500">
          Example: <span className="font-semibold text-gray-700">{fiscalYearLabel(exampleYear, month)}</span> ={' '}
          {fiscalYearRange(exampleYear, month)}
        </p>
        {month !== 1 && (
          <p className="mt-1 text-xs text-gray-400">A year is named after the calendar year it starts in.</p>
        )}
      </div>

      {month !== initialMonth && (
        <p className="rounded-xl border border-amber-100 bg-amber-50 p-3 text-xs font-medium text-amber-700">
          Saving will reset the year filter to All time. Balances and reports will use the new year period.
        </p>
      )}

      <SubmitButton>Save Financial Year</SubmitButton>
    </form>
  )
}
