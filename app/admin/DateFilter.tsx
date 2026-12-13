import Link from 'next/link'

// Plain GET form: no client JS needed. Hidden inputs keep tab / account / type.
export default function DateFilter({
  hidden,
  from,
  to,
  clearHref,
}: {
  hidden: Record<string, string>
  from: string
  to: string
  clearHref: string
}) {
  const active = Boolean(from || to)
  const dateCls =
    'w-full min-w-0 px-3 py-2.5 rounded-xl border border-[#E5E7EB] bg-white text-black text-sm focus:ring-1 focus:ring-[#131924] focus:outline-none'
  return (
    <form method="get" className="flex flex-col gap-2">
      {Object.entries(hidden).map(([k, v]) =>
        v ? <input key={k} type="hidden" name={k} value={v} /> : null
      )}
      <div className="flex flex-col sm:flex-row sm:items-end gap-3">
        <div className="grid grid-cols-2 gap-3 flex-1 min-w-0">
          <label className="block min-w-0">
            <span className="block text-xs text-gray-500 mb-1">From</span>
            <input type="date" name="from" defaultValue={from} className={dateCls} />
          </label>
          <label className="block min-w-0">
            <span className="block text-xs text-gray-500 mb-1">To</span>
            <input type="date" name="to" defaultValue={to} className={dateCls} />
          </label>
        </div>
        <div className="flex gap-2">
          <button
            type="submit"
            className="flex-1 sm:flex-none bg-[#131924] text-white font-semibold text-sm px-5 min-h-[42px] rounded-xl hover:bg-gray-800 transition-colors"
          >
            Search
          </button>
          {active && (
            <Link
              href={clearHref}
              className="flex items-center justify-center text-sm font-semibold text-gray-600 border border-[#E5E7EB] bg-white px-4 min-h-[42px] rounded-xl hover:bg-gray-50"
            >
              Clear
            </Link>
          )}
        </div>
      </div>
      <p className="text-xs text-gray-400">Same date in both boxes shows that single day.</p>
    </form>
  )
}
