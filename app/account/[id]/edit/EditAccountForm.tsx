'use client'
import { useState, useTransition, type FormEvent, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { Loader2, AlertCircle } from 'lucide-react'
import { editaccount } from '@/app/actions'
import { ConfirmModal } from '@/components/ConfirmModal'
export default function EditAccountForm({
  accountId,
  account,
  folders,
  documentsSlot
}: {
  accountId: string
  account: any
  folders: { id: string, name: string }[]
  documentsSlot?: ReactNode
}) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [pendingFormData, setPendingFormData] = useState<FormData | null>(null)
  const saveAccountChanges = (formData: FormData) => {
    setErrorMsg(null)
    startTransition(async () => {
      try {
        await editaccount(accountId, formData)
        setPendingFormData(null)
        router.replace(`/account/${accountId}`)
      } catch (error) {
        console.error('Error updating account:', error)
        setPendingFormData(null)
        const message =
          error instanceof Error &&
          error.message &&
          !error.message.includes('Server Components render')
            ? error.message
            : 'Failed to update account. Please try again.'
        setErrorMsg(message)
      }
    })
  }
  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (isPending) return
    setErrorMsg(null)
    const formData = new FormData(e.currentTarget)
    const submittedName = (formData.get('name') as string) ?? ''
    const originalName = account.name ?? ''
    if (submittedName !== originalName) {
      setPendingFormData(formData)
      return
    }
    saveAccountChanges(formData)
  }
  return (
    <>
      <form onSubmit={handleSubmit} className="flex flex-col gap-5">
        {errorMsg && (
          <div className="p-3.5 bg-red-50 text-red-700 rounded-xl text-sm font-medium flex items-start gap-2.5 border border-red-100">
            <AlertCircle size={18} className="shrink-0 mt-0.5 text-red-600" />
            <p>{errorMsg}</p>
          </div>
        )}
      <div>
        <label className="block text-sm font-medium text-gray-700 mb-1">Name *</label>
        <input name="name" type="text" required defaultValue={account.name} className="w-full px-4 py-3 rounded-xl border border-[#E5E7EB] focus:ring-1 focus:ring-[#131924] focus:outline-none" />
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Father Name</label>
          <input name="father_name" type="text" defaultValue={account.father_name || ''} className="w-full px-4 py-3 rounded-xl border border-[#E5E7EB] focus:ring-1 focus:ring-[#131924] focus:outline-none" />
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Phone Number</label>
          <input name="phone" type="tel" defaultValue={account.phone || ''} className="w-full px-4 py-3 rounded-xl border border-[#E5E7EB] focus:ring-1 focus:ring-[#131924] focus:outline-none" />
        </div>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Area</label>
          <input name="area" type="text" defaultValue={account.area || ''} className="w-full px-4 py-3 rounded-xl border border-[#E5E7EB] focus:ring-1 focus:ring-[#131924] focus:outline-none" />
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Reference Person</label>
          <input name="reference_person" type="text" defaultValue={account.reference_person || ''} className="w-full px-4 py-3 rounded-xl border border-[#E5E7EB] focus:ring-1 focus:ring-[#131924] focus:outline-none" />
        </div>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">CNIC</label>
          <input name="cnic" type="text" defaultValue={account.cnic || ''} className="w-full px-4 py-3 rounded-xl border border-[#E5E7EB] focus:ring-1 focus:ring-[#131924] focus:outline-none" />
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Main Crop</label>
          <input name="crop" type="text" defaultValue={account.crop || ''} className="w-full px-4 py-3 rounded-xl border border-[#E5E7EB] focus:ring-1 focus:ring-[#131924] focus:outline-none" />
        </div>
      </div>
      <div>
        <label className="block text-sm font-medium text-gray-700 mb-1">Folder</label>
        <select
          name="folder_id"
          defaultValue={account.folder_id || "none"}
          className="w-full px-4 py-3 rounded-xl border border-[#E5E7EB] bg-white focus:ring-1 focus:ring-[#131924] focus:outline-none"
        >
          <option value="none">No Folder (Home Screen)</option>
          {folders?.map(folder => (
            <option key={folder.id} value={folder.id}>{folder.name}</option>
          ))}
        </select>
      </div>
      <div>
        <label className="block text-sm font-medium text-gray-700 mb-1">Additional Note / Remarks</label>
        <textarea
          name="note"
          rows={3}
          defaultValue={account.note || ''}
          className="w-full px-4 py-3 rounded-xl border border-[#E5E7EB] focus:ring-1 focus:ring-[#131924] focus:outline-none resize-none"
        ></textarea>
      </div>
      {documentsSlot}
      <button
        type="submit"
        disabled={isPending}
        className="w-full bg-[#131924] text-white font-bold py-3.5 sm:py-4 rounded-xl mt-4 hover:bg-gray-800 active:scale-[0.99] transition-all disabled:opacity-70 disabled:cursor-not-allowed flex items-center justify-center gap-2"
      >
        {isPending && <Loader2 size={18} className="animate-spin" />}
        {isPending ? 'Saving Changes...' : 'Save Changes'}
      </button>
    </form>
      <ConfirmModal
        isOpen={Boolean(pendingFormData)}
        onClose={() => {
          if (!isPending) setPendingFormData(null)
        }}
        onConfirm={() => {
          if (pendingFormData && !isPending) {
            saveAccountChanges(pendingFormData)
          }
        }}
        title="Change Account Name?"
        description={`WARNING: "${account.name}" will be renamed to "${(pendingFormData?.get('name') as string) ?? ''}" everywhere. This changes the name on ALL previous records in the Entry Book, Day Book, Ledger and Outstanding. Only continue if this is the same account (a spelling fix), not a different person.`}
        confirmText="Yes, Rename Everywhere"
        isDestructive={true}
        requireWord="RENAME"
        isLoading={isPending}
      />
    </>
  )
}
