// Helpers for a configurable financial year (any start month).
// A financial year is NAMED BY THE CALENDAR YEAR IT STARTS IN:
//   start month 3 -> FY 2026 = Mar 2026 .. Feb 2027  (label "2026–27")
//   start month 1 -> FY 2026 = Jan 2026 .. Dec 2026  (label "2026")
// Pure functions only, so both server and client components can import this file.

export const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]
export const MONTH_SHORT = MONTH_NAMES.map((m) => m.slice(0, 3))

export function normalizeStartMonth(value: unknown): number {
  const n = Number(value)
  return Number.isInteger(n) && n >= 1 && n <= 12 ? n : 1
}

// Financial year (start year) that a 'YYYY-MM-DD' date falls into
export function fiscalYearOf(dateStr: string, startMonth: number): number {
  const year = parseInt(dateStr.slice(0, 4), 10)
  const month = parseInt(dateStr.slice(5, 7), 10)
  return month < startMonth ? year - 1 : year
}

// "2026" for a January start, otherwise "2026–27"
export function fiscalYearLabel(year: number | string, startMonth: number): string {
  const y = Number(year)
  if (startMonth === 1) return String(y)
  return `${y}–${String((y + 1) % 100).padStart(2, '0')}`
}

// "Mar 2026 – Feb 2027"
export function fiscalYearRange(year: number | string, startMonth: number): string {
  const y = Number(year)
  const endMonth = startMonth === 1 ? 12 : startMonth - 1
  const endYear = startMonth === 1 ? y : y + 1
  return `${MONTH_SHORT[startMonth - 1]} ${y} – ${MONTH_SHORT[endMonth - 1]} ${endYear}`
}

// Reads the saved start month (defaults to January if nothing is saved yet)
export async function getFiscalStartMonth(supabase: { from: (table: string) => any }): Promise<number> {
  try {
    const { data } = await supabase.from('app_settings').select('value').eq('key', 'fy_start_month').maybeSingle()
    return normalizeStartMonth(data?.value)
  } catch {
    return 1
  }
}
