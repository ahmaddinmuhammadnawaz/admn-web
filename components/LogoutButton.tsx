'use client'

import { useState, useRef } from 'react'
import { LogOut } from 'lucide-react'
import { useFormStatus } from 'react-dom'
import { ConfirmModal } from './ConfirmModal'

export function LogoutButton() {
  const [showModal, setShowModal] = useState(false)
  const buttonRef = useRef<HTMLButtonElement>(null)

  // This hook detects if the parent form is currently submitting
  const { pending } = useFormStatus()

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onClick={() => !pending && setShowModal(true)}
        disabled={pending}
        className="cursor-pointer text-white/90 active:text-white md:hover:text-white transition-colors p-1"
        title="Sign out"
      >
        <LogOut size={21} strokeWidth={2} />
      </button>

      <ConfirmModal
        isOpen={showModal}
        // Keep the popup open while signing out
        onClose={() => !pending && setShowModal(false)}
        onConfirm={() => {
          // Leave the popup open: it shows its own spinner while the form submits
          // Stops the login screen from asking for a fingerprint right away
          sessionStorage.setItem('admn_manual_logout', '1')
          buttonRef.current?.closest('form')?.requestSubmit()
        }}
        title="Sign Out"
        description="Are you sure you want to log out of your account?"
        confirmText="Log Out"
        loadingText="Logging out..."
      />
    </>
  )
}
