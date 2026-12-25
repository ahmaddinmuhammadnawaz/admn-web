'use client'

import { useEffect, useRef, useState } from 'react'
import { Fingerprint, Loader2 } from 'lucide-react'
import { createClient } from '@/utils/supabase/client'

// Set only on devices where fingerprint login was turned on.
export const PASSKEY_FLAG = 'admn_passkey'

export default function PasskeyLogin() {
  const [enabled, setEnabled] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const prompted = useRef(false)

  const login = async () => {
    setBusy(true)
    setError('')
    try {
      const { error } = await createClient().auth.signInWithPasskey()
      if (!error) {
        window.location.replace('/')
        return
      }
      setError('Fingerprint login did not finish. Try again or use your password.')
    } catch {
      setError('Fingerprint login is not available. Use your password.')
    }
    setBusy(false)
  }

  useEffect(() => {
    if (!localStorage.getItem(PASSKEY_FLAG) || prompted.current) return
    prompted.current = true
    setEnabled(true)
    // After a manual logout, wait for a tap instead of prompting
    if (sessionStorage.getItem('admn_manual_logout')) {
      sessionStorage.removeItem('admn_manual_logout')
      return
    }
    login() // ask for the fingerprint as soon as the app opens
  }, [])

  if (!enabled) return null

  return (
    <div className="mt-3">
      <button
        type="button"
        onClick={login}
        disabled={busy}
        className="w-full flex items-center justify-center gap-2 py-3.5 rounded-xl border border-[#131924] text-[#131924] font-bold disabled:opacity-60"
      >
        {busy ? <Loader2 size={20} className="animate-spin" /> : <Fingerprint size={20} />}
        Login with fingerprint
      </button>
      {error && <p role="alert" className="mt-2 text-center text-sm text-red-600">{error}</p>}
    </div>
  )
}
