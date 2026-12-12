export default function AdminLoading() {
  return (
    <main className="bg-[#F7F8FA] min-h-screen flex flex-col">
      <header className="bg-[#131924] safe-top sticky top-0 z-30">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 animate-pulse">
          <div className="h-14 flex items-center justify-between">
            <div className="h-5 w-16 bg-white/10 rounded" />
            <div className="h-5 w-24 bg-white/10 rounded" />
          </div>
          <div className="flex gap-6">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="py-3">
                <div className="h-5 w-14 bg-white/10 rounded" />
              </div>
            ))}
          </div>
        </div>
      </header>
      <div className="flex-1 max-w-3xl mx-auto w-full px-4 sm:px-6 py-6 pb-24 flex flex-col gap-4 animate-pulse">
        <div className="h-5 w-40 bg-gray-200 rounded" />
        <div className="h-11 w-full bg-gray-200 rounded-xl" />
        <div className="bg-white rounded-2xl border border-[#E5E7EB] divide-y divide-[#EEF0F2]">
          {[1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="px-4 py-4 flex justify-between">
              <div className="h-4 w-32 bg-gray-200 rounded" />
              <div className="h-4 w-16 bg-gray-100 rounded" />
            </div>
          ))}
        </div>
      </div>
    </main>
  )
}
