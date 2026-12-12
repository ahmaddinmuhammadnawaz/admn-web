'use client'

import { useState, useTransition } from 'react'
import { Trash2 } from 'lucide-react'
import { ConfirmModal } from '@/components/ConfirmModal'
import { AlertModal } from '@/components/AlertModal'
import { permanentlyDeleteAccount } from '@/app/actions'

export default function PermanentDeleteButton({
  accountId,
  accountName,
}: {
  accountId: string
  accountName: string
}) {
  const [isOpen, setIsOpen] = useState(false)
  const [isPending, startTransition] = useTransition()
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const handleDelete = () => {
    if (isPending) return
    startTransition(async () => {
      try {
        const result = await permanentlyDeleteAccount(accountId)
        setIsOpen(false)
        if (result?.error) setErrorMessage(result.error)
      } catch {
        setIsOpen(false)
        setErrorMessage('Failed to delete the account. Please try again.')
      }
    })
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        disabled={isPending}
        className="shrink-0 flex items-center gap-2 px-3.5 py-2 rounded-xl text-sm font-semibold bg-[#DC2626]/10 text-[#DC2626] hover:bg-[#DC2626]/20 transition-colors disabled:opacity-50"
        title="Delete permanently"
      >
        <Trash2 size={18} strokeWidth={2.25} />
        <span>Delete permanently</span>
      </button>

      <ConfirmModal
        isOpen={isOpen}
        onClose={() => {
          if (!isPending) setIsOpen(false)
        }}
        onConfirm={handleDelete}
        title="Delete Permanently"
        description={`"${accountName}" has no entries. It will be removed for good and cannot be restored. Continue?`}
        confirmText="Delete permanently"
        isDestructive={true}
        isLoading={isPending}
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
