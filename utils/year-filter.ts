import { cookies } from 'next/headers'
import { createClient } from '@/utils/supabase/server'
import { fiscalYearLabel, getFiscalStartMonth } from '@/utils/fiscal'

export async function getYearFilter(): Promise<{
  label: string
  years: number[] | null
  carry: boolean
  startMonth: number // first month of the financial year (1 = January)
}> {
  const cookieStore = await cookies()
  const startMonth = await getFiscalStartMonth(await createClient())
  const raw = cookieStore.get('selected_year')?.value
  // Carry-forward only makes sense together with specific years
  const carryCookie = cookieStore.get('carry_forward')?.value === '1'

  if (!raw) {
    return { label: 'All time', years: null, carry: false, startMonth }
  }

  let decoded = raw
  try {
    decoded = decodeURIComponent(raw)
  } catch {
    decoded = raw
  }

  const value = decoded.trim()
  if (!value || value === 'All') {
    return { label: 'All time', years: null, carry: false, startMonth }
  }

  const years = value
    .split(',')
    .map((part) => part.trim())
    .filter((part) => /^\d{4}$/.test(part))
    .map((part) => parseInt(part, 10))

  if (years.length === 0) {
    return { label: 'All time', years: null, carry: false, startMonth }
  }

  return {
    label: years.map((y) => fiscalYearLabel(y, startMonth)).join(', ') + (carryCookie ? ' + opening balance' : ''),
    years,
    carry: carryCookie,
    startMonth,
  }
}
