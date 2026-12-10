'use client'

import { useState, useTransition } from 'react'
import { ConfirmModal } from '@/components/ConfirmModal'
import { AlertModal } from '@/components/AlertModal'
import { toggleAccountStatus } from '@/app/actions'
import { isAccountSettled } from '@/utils/account'

const UNSETTLED_CLOSE_MESSAGE =
  'Unsettled accounts (with remaining debit or credit) cannot be closed. Settle the balance to 0 first.'

export default function ToggleStatusButton({
  accountId,
  currentStatus,
  balance,
}: {
  accountId: string
  currentStatus: string
  balance: number | string | null | undefined
}) {
  const [showModal, setShowModal] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()

  const isActive = currentStatus === 'Active'
  const settled = isAccountSettled({ balance })
  const cannotClose = isActive && !settled

  const buttonText = isActive ? 'Close Account' : 'Re-open Account'
  const modalTitle = isActive ? 'Close Account' : 'Re-open Account'
  const modalDesc = isActive
    ? cannotClose
      ? UNSETTLED_CLOSE_MESSAGE
      : 'Are you sure you want to close this account? It will be moved to your Closed History.'
    : 'Are you sure you want to re-open this account? It will become active and appear on your main dashboard again.'

  const handleConfirm = () => {
    if (cannotClose || isPending) return
    startTransition(async () => {
      try {
        await toggleAccountStatus(accountId, currentStatus)
        setShowModal(false)
      } catch (err) {
        setShowModal(false)
        const message =
          err instanceof Error && err.message && !err.message.includes('Server Components render')
            ? err.message
            : 'Failed to update account status. Please try again.'
        setErrorMessage(message)
      }
    })
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          if (cannotClose || isPending) return
          setShowModal(true)
        }}
        disabled={cannotClose || isPending}
        title={cannotClose ? UNSETTLED_CLOSE_MESSAGE : buttonText}
        aria-disabled={cannotClose || isPending}
        className={`text-sm font-medium transition-colors ${
          cannotClose
            ? 'text-white/35 cursor-not-allowed'
            : 'text-white/70 hover:text-white'
        }`}
      >
        {buttonText}
      </button>

      <ConfirmModal
        isOpen={showModal}
        onClose={() => {
          if (!isPending) setShowModal(false)
        }}
        onConfirm={handleConfirm}
        title={modalTitle}
        description={modalDesc}
        confirmText={buttonText}
        isDestructive={isActive}
        isLoading={isPending}
        confirmDisabled={cannotClose}
      />

      <AlertModal
        isOpen={Boolean(errorMessage)}
        onClose={() => setErrorMessage(null)}
        title="Cannot Update Account"
        message={errorMessage ?? ''}
      />
    </>
  )
}
