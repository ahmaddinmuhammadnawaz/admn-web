import type { SupabaseClient } from '@supabase/supabase-js'

export type PageTotals = { debit: number; credit: number }

// Debit/credit totals for each Entry Book or Day Book page.
// Returns null if loading fails, so the cards never show a wrong zero.
export async function getPageTotals(
  supabase: SupabaseClient,
  table: 'daily_entries' | 'daybook_entries',
  pageIds: string[]
): Promise<Map<string, PageTotals> | null> {
  const totals = new Map<string, PageTotals>()
  const CHUNK = 100 // keeps the request URL short
  const PAGE = 1000 // Supabase returns at most 1000 rows per request

  for (let i = 0; i < pageIds.length; i += CHUNK) {
    const ids = pageIds.slice(i, i + CHUNK)
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await supabase
        .from(table)
        .select('id, page_id, debit, credit')
        .in('page_id', ids)
        .order('id')
        .range(from, from + PAGE - 1)

      if (error) {
        console.error(`Error loading totals from ${table}:`, error)
        return null
      }

      for (const row of data) {
        const t = totals.get(row.page_id) ?? { debit: 0, credit: 0 }
        t.debit += Number(row.debit) || 0
        t.credit += Number(row.credit) || 0
        totals.set(row.page_id, t)
      }

      if (data.length < PAGE) break
    }
  }

  return totals
}
