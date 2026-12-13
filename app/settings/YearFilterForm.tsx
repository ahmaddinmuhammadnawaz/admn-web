'use client'

import { useState } from 'react'
import { SubmitButton } from '@/components/SubmitButton'
import { fiscalYearLabel } from '@/utils/fiscal'

export default function YearFilterForm({ 
  years, 
  initialSelected, 
  action, 
  startMonth = 1 
}: { 
  years: string[], 
  initialSelected: string, 
  action: (formData: FormData) => void, 
  startMonth?: number 
}) {
  // Initialize state based on the current cookie value
  const [selected, setSelected] = useState<string[]>(
    initialSelected === 'All' ? ['All'] : initialSelected.split(',')
  )

  const handleCheck = (val: string) => {
    if (val === 'All') {
      // If "All" is clicked, wipe out everything else
      setSelected(['All'])
    } else {
      // If a specific year is clicked, ensure "All" is removed
      let newSelected = selected.filter(y => y !== 'All')
      
      if (newSelected.includes(val)) {
        // Toggle off if already selected
        newSelected = newSelected.filter(y => y !== val)
      } else {
        // Toggle on
        newSelected.push(val)
      }
      
      // If they uncheck all specific years, default back to "All"
      if (newSelected.length === 0) {
        newSelected = ['All']
      }
      
      setSelected(newSelected)
    }
  }

  return (
    <form action={action} className="flex flex-col gap-5">
      <div>
        <label className="block text-sm font-medium text-gray-700 mb-3">Select Years to Display</label>
        
        {/* One list that scrolls, so it stays the same size as years add up */}
        <div className="max-h-60 divide-y divide-[#E5E7EB] overflow-y-auto rounded-xl border border-[#E5E7EB] bg-white">
          {['All', ...[...years].sort((a, b) => Number(b) - Number(a))].map(year => (
            <label key={year} className="flex cursor-pointer items-center justify-between px-4 py-3 text-sm font-semibold text-gray-800 hover:bg-gray-50">
              {year === 'All' ? 'All time' : fiscalYearLabel(year, startMonth)}
              <input
                type="checkbox"
                name="year"
                value={year}
                checked={selected.includes(year)}
                onChange={() => handleCheck(year)}
                className="h-4 w-4 accent-[#131924]"
              />
            </label>
          ))}
        </div>
      </div>
      <SubmitButton>Save Preferences</SubmitButton>
    </form>
  )
}
