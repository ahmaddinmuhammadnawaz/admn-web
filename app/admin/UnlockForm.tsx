'use client'

import { useActionState } from 'react'
import Link from 'next/link'
import { Loader2 } from 'lucide-react'
import { unlockAdmin } from './actions'

export default function UnlockForm() {
  const [state, action, pending] = useActionState(unlockAdmin, { error: null as string | null })
  return (
    <main className="bg-[#F7F8FA] min-h-screen flex flex-col">
      <header className="bg-[#131924] safe-top">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between">
          <span className="text-lg font-bold text-white">Admin</span>
          <Link
            href="/"
            className="-mr-3 px-3 py-2 text-sm font-semibold text-white/70 hover:text-white transition-colors"
          >
            Home
          </Link>
        </div>
        <div className="h-24 sm:h-28" />
      </header>

      <div className="flex-1 w-full px-4 -mt-16 sm:-mt-20 pb-16">
        <div className="max-w-sm mx-auto">
          <form
            action={action}
            className="bg-white rounded-2xl border border-[#E5E7EB] shadow-[0_8px_30px_rgb(0,0,0,0.08)] p-6 sm:p-7 flex flex-col gap-5"
          >
            <div>
              <h1 className="text-xl font-bold text-gray-900">Restricted area</h1>
              <p className="text-sm text-gray-500 mt-1.5 leading-relaxed">
                Enter the admin passphrase to continue. You will be locked out again after 20 minutes.
              </p>
            </div>

            <label className="block">
              <span className="block text-xs font-medium text-gray-500 mb-1.5">Passphrase</span>
              <input
                type="password"
                name="passphrase"
                required
                autoFocus
                autoComplete="off"
                className="w-full px-4 py-3 rounded-xl border border-[#E5E7EB] focus:ring-1 focus:ring-[#131924] focus:border-[#131924] focus:outline-none text-black"
              />
            </label>

            {state.error && <p className="text-sm text-red-600 -mt-2">{state.error}</p>}

            <div className="flex flex-col gap-2">
              <button
                type="submit"
                disabled={pending}
                className="bg-[#131924] text-white font-semibold py-3 rounded-xl hover:bg-gray-800 active:scale-[0.99] transition-all disabled:opacity-60 flex items-center justify-center gap-2"
              >
                {pending && <Loader2 size={16} className="animate-spin" />}
                Unlock
              </button>
              <Link
                href="/"
                className="text-center text-sm font-semibold text-gray-500 hover:text-gray-900 py-2.5 transition-colors"
              >
                Back to home
              </Link>
            </div>
          </form>

          <p className="text-center text-xs text-gray-400 mt-5">
            Every action taken here is recorded in the audit log.
          </p>
        </div>
      </div>
    </main>
  )
}
