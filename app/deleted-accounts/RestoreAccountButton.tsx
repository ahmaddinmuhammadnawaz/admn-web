'use client'

import { useState, useTransition } from 'react'
import { RotateCcw, Loader2 } from 'lucide-react'
import { AlertModal } from '@/components/AlertModal'
import { restoreAccount } from '@/app/actions'

export default function RestoreAccountButton({
  accountId,
  variant = 'card',
}: {
  accountId: string
  variant?: 'card' | 'header'
}) {
  const [isPending, startTransition] = useTransition()
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const handleRestore = () => {
    if (isPending) return
    startTransition(async () => {
      try {
        const result = await restoreAccount(accountId)
        if (result?.error) setErrorMessage(result.error)
      } catch {
        setErrorMessage('Failed to restore account. Please try again.')
      }
    })
  }

  const className =
    variant === 'header'
      ? 'text-white/80 hover:text-white p-2 sm:px-3 sm:py-2 flex items-center justify-center transition-colors rounded-lg hover:bg-white/10 disabled:opacity-50'
      : 'shrink-0 flex items-center gap-2 px-3.5 py-2 rounded-xl text-sm font-semibold bg-[#16A34A]/10 text-[#16A34A] hover:bg-[#16A34A]/20 transition-colors disabled:opacity-50'

  return (
    <>
      <button
        type="button"
        onClick={handleRestore}
        disabled={isPending}
        className={className}
        title="Restore account"
      >
        {isPending ? (
          <Loader2 size={18} className="animate-spin" />
        ) : (
          <RotateCcw size={18} strokeWidth={2.25} />
        )}
        <span className={variant === 'header' ? 'hidden md:inline ml-2 text-sm font-medium' : ''}>
          Restore
        </span>
      </button>
      <AlertModal
        isOpen={Boolean(errorMessage)}
        onClose={() => setErrorMessage(null)}
        title="Cannot Restore Account"
        message={errorMessage ?? ''}
      />
    </>
  )
}
