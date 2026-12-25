'use client'

import { useEffect, useRef, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Printer, Loader2 } from 'lucide-react'

// If the ledger has more than one page, loads every entry first, then prints.
export default function LedgerPrintButton({
  printTitle,
  needsAll,
}: {
  printTitle: string
  needsAll: boolean
}) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const wantsPrint = useRef(false)

  const print = () => {
    const originalTitle = document.title
    document.title = printTitle
    window.addEventListener('afterprint', () => { document.title = originalTitle }, { once: true })
    window.print()
  }

  // Runs once the full list has arrived
  useEffect(() => {
    if (!wantsPrint.current || needsAll || isPending) return
    wantsPrint.current = false
    print()
  })

  const handleClick = () => {
    if (!needsAll) return print()
    wantsPrint.current = true
    const params = new URLSearchParams(window.location.search)
    params.set('all', '1')
    params.delete('page')
    startTransition(() => router.replace(`?${params.toString()}`, { scroll: false }))
  }

  return (
    <button
      onClick={handleClick}
      disabled={isPending}
      className="no-print ml-auto sm:ml-0 flex shrink-0 items-center gap-2 px-3.5 py-2 rounded-full text-sm font-semibold bg-white text-[#131924] border border-[#E5E7EB] hover:border-[#131924] transition-colors disabled:opacity-60"
      title="Print or save as PDF"
      aria-label="Print"
    >
      {isPending ? <Loader2 size={15} className="animate-spin" /> : <Printer size={15} strokeWidth={2.25} />}
      <span className="hidden sm:inline">Print</span>
    </button>
  )
}
