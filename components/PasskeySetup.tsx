'use client'

import { useEffect, useState } from 'react'
import { KeyRound } from 'lucide-react'
import { createClient } from '@/utils/supabase/client'
import { PASSKEY_FLAG } from './PasskeyLogin'

export default function PasskeySetup() {
  const [supported, setSupported] = useState(false)
  const [on, setOn] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')

  useEffect(() => {
    window.PublicKeyCredential?.isUserVerifyingPlatformAuthenticatorAvailable()
      .then((ok) => {
        setSupported(ok)
        setOn(Boolean(localStorage.getItem(PASSKEY_FLAG)))
      })
      .catch(() => undefined)
  }, [])

  const enable = async () => {
    setBusy(true)
    setMessage('')
    try {
      const { error } = await createClient().auth.registerPasskey()
      // "InvalidStateError" means this device already has a passkey.
      if (error && error.name !== 'InvalidStateError') {
        setMessage(error.message)
      } else {
        localStorage.setItem(PASSKEY_FLAG, '1')
        setOn(true)
      }
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Could not set up Quick Login.')
    }
    setBusy(false)
  }

  // Hides the button on this device only. The passkey can be deleted in Supabase.
  const disable = () => {
    localStorage.removeItem(PASSKEY_FLAG)
    setOn(false)
  }

  if (!supported) return null

  return (
    <div className="bg-white rounded-2xl sm:rounded-3xl border border-[#E5E7EB] shadow-sm p-5 sm:p-8 mb-6">
      <div className="flex items-center gap-3 mb-4">
        <div className="bg-[#131924]/5 p-2 rounded-lg">
          <KeyRound size={20} className="text-[#131924]" />
        </div>
        <h2 className="text-lg sm:text-xl font-bold text-gray-900">Quick Login</h2>
      </div>
      <p className="text-sm text-gray-600 mb-4">
        {on ? 'Turned on for this device.' : 'Log in with your fingerprint or screen lock instead of your password.'}
      </p>
      <button
        type="button"
        onClick={on ? disable : enable}
        disabled={busy}
        className="w-full bg-[#131924] text-white font-bold py-3.5 rounded-xl disabled:opacity-70"
      >
        {busy ? 'Waiting...' : on ? 'Turn off on this device' : 'Turn on'}
      </button>
      {message && <p role="alert" className="mt-3 text-sm text-red-600">{message}</p>}
    </div>
  )
}
