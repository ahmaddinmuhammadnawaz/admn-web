import { createClient } from '@/utils/supabase/server'
import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import DaybookEntryClient from './DaybookEntryClient'
import TransferButton from './TransferButton'
import DeleteDaybookPageButton from './DeleteDaybookPageButton'
import { notFound } from 'next/navigation'

export default async function DaybookPageDetails({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const supabase = await createClient()

  const [ { data: page }, { data: entries }, { data: accounts } ] = await Promise.all([
    supabase.from('daybook_pages').select('*').eq('id', id).single(),
    supabase.from('daybook_entries').select('*, accounts(name)').eq('page_id', id).order('created_at', { ascending: true }),
    supabase.from('accounts').select('id, name, area').eq('status', 'Active').is('deleted_at', null).order('name')
  ])

  if (!page) notFound()

  return (
    <main className="bg-[#F7F8FA] min-h-screen flex flex-col relative pb-28">
      
      {/* --- CLEAN TOP BAR --- */}
      <div className="bg-[#131924] w-full safe-top shadow-md relative z-10">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-4 sm:py-5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 text-white min-w-0">
            <Link href="/daybook" className="text-white/80 hover:text-white transition-colors shrink-0 p-1 -ml-1">
              <ArrowLeft size={22} strokeWidth={2.25} />
            </Link>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-bold truncate tnum">
                {new Date(page.work_date + 'T00:00:00').toLocaleDateString('en-GB')}
              </h1>
              <p className="text-[13px] sm:text-sm text-white/60">
                {page.is_transferred ? 'Transferred to ledger' : 'Not transferred'}
              </p>
            </div>
          </div>
          
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
              {/* Delete button (only if not transferred) */}
              {!page.is_transferred && (
                <DeleteDaybookPageButton pageId={page.id} />
              )}

              {/* Only show transfer button if there are entries and it's not transferred yet */}
              {!page.is_transferred && entries && entries.length > 0 && (
                <div>
                  <TransferButton pageId={page.id} />
                </div>
              )}
          </div>
        </div>
      </div>

      <div className="flex-1 p-4 md:p-6 lg:p-8 max-w-5xl mx-auto w-full">
        <DaybookEntryClient page={page} entries={entries || []} accounts={accounts || []} />
      </div>
    </main>
  )
}
