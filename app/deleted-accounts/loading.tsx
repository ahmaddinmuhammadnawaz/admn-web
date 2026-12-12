export default function DeletedAccountsLoading() {
  return (
    <main className="bg-[#F7F8FA] min-h-screen">
      <div className="bg-[#131924] w-full safe-top shadow-md">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-5 flex items-center gap-3 animate-pulse">
          <div className="w-6 h-6 bg-white/10 rounded-md" />
          <div className="w-6 h-6 bg-white/10 rounded-md" />
          <div className="h-7 w-44 bg-white/10 rounded-md" />
        </div>
      </div>
      <div className="max-w-5xl mx-auto p-4 sm:p-6 lg:p-8 animate-pulse">
        <div className="h-4 w-full max-w-xl bg-gray-200 rounded mb-4" />
        <div className="flex flex-col gap-3">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="bg-white border border-[#E5E7EB] rounded-2xl p-4 sm:p-5 flex items-center justify-between gap-4 shadow-sm">
              <div className="flex flex-col gap-2">
                <div className="h-5 w-36 bg-gray-200 rounded" />
                <div className="h-3 w-48 bg-gray-100 rounded" />
                <div className="h-3 w-24 bg-gray-100 rounded" />
              </div>
              <div className="flex items-center gap-4 shrink-0">
                <div className="h-4 w-20 bg-gray-200 rounded" />
                <div className="h-9 w-20 bg-gray-200 rounded-lg" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </main>
  )
}
