'use client'

import { useState, useTransition } from 'react'
import { Trash2 } from 'lucide-react'
import { ConfirmModal } from '@/components/ConfirmModal'
import { AlertModal } from '@/components/AlertModal'
import { deleteAccount } from '@/app/actions'

type Counts = { ledger: number; daily: number; daybook: number }

export default function DeleteAccountButton({
  accountId,
  isClosed,
  isSettled,
  counts,
  countsUnknown = false,
}: {
  accountId: string
  isClosed: boolean
  isSettled: boolean
  counts: Counts
  countsUnknown?: boolean
}) {
  const [showModal, setShowModal] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()

  const handleConfirm = () => {
    setShowModal(false)
    startTransition(async () => {
      const res = await deleteAccount(accountId)
      if (res?.error) setErrorMessage(res.error)
    })
  }

  const total = counts.ledger + counts.daily + counts.daybook
  // If counting failed, assume there are entries
  const hasEntries = countsUnknown || total > 0
  const blockedReason = !hasEntries
    ? null
    : !isSettled
      ? 'Settle the balance to 0, then close the account before deleting it.'
      : !isClosed
        ? 'Close the account before deleting it.'
        : null
  let description =
    'This account will be moved to Deleted Accounts. You can restore it at any time.'
  if (!countsUnknown && total > 0) {
    const parts: string[] = []
    if (counts.ledger > 0) parts.push(`${counts.ledger} Ledger ${counts.ledger === 1 ? 'entry' : 'entries'}`)
    if (counts.daily > 0) parts.push(`${counts.daily} Entry Book ${counts.daily === 1 ? 'entry' : 'entries'}`)
    if (counts.daybook > 0) parts.push(`${counts.daybook} Day Book ${counts.daybook === 1 ? 'entry' : 'entries'}`)
    description += ` Its ${parts.join(', ')} will NOT be deleted and the balance stays the same.`
  } else {
    description += ' Any entries it has will NOT be deleted and the balance stays the same.'
  }

  return (
    <>
      <button
        type="button"
        onClick={() => (blockedReason ? setErrorMessage(blockedReason) : setShowModal(true))}
        disabled={isPending}
        className={`p-2 sm:px-3 sm:py-2 flex items-center justify-center transition-colors rounded-lg ${
          blockedReason ? 'text-white/35' : 'text-white/80 hover:text-red-400 hover:bg-red-500/10'
        }`}
        title={blockedReason ?? 'Delete Account'}
      >
        <Trash2 size={18} strokeWidth={2.25} />
        <span className="hidden md:inline ml-2 text-sm font-medium">Delete</span>
      </button>
      <ConfirmModal
        isOpen={showModal}
        onClose={() => setShowModal(false)}
        onConfirm={handleConfirm}
        title="Delete Account"
        description={description}
        confirmText="Delete Account"
        isDestructive={true}
      />
      <AlertModal
        isOpen={Boolean(errorMessage)}
        onClose={() => setErrorMessage(null)}
        title="Cannot Delete Account"
        message={errorMessage ?? ''}
      />
    </>
  )
}
