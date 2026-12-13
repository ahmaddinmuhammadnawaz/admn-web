'use client'

import { useEffect, useRef, useState, useTransition } from 'react'
import { ChevronLeft, ChevronRight, Loader2, Plus } from 'lucide-react'
import { createClient } from '@/utils/supabase/client'
import { deleteAccountDocument, registerAccountDocument } from '@/utils/account-document-actions'
import { ConfirmModal } from '@/components/ConfirmModal'

export type AccountDoc = { id: string; url: string; name: string }

const BUCKET = 'account-documents'
const MAX_DOCS = 20

// Phone photos are 3-10 MB. Resize to ~2200px JPEG (usually 300-800 KB): still
// perfectly readable for a contract page, and fast to upload on mobile data.
async function compressImage(file: File, maxSide = 2200, quality = 0.82): Promise<Blob> {
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch {
    bitmap = await createImageBitmap(file)
  }
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
  const w = Math.round(bitmap.width * scale)
  const h = Math.round(bitmap.height * scale)
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas unavailable')
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, w, h)
  ctx.drawImage(bitmap, 0, 0, w, h)
  bitmap.close()
  return await new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Compression failed'))), 'image/jpeg', quality)
  )
}

export default function AccountDocuments({
  accountId,
  documents,
  editable,
}: {
  accountId: string
  documents: AccountDoc[]
  editable: boolean
}) {
  const [viewIndex, setViewIndex] = useState<number | null>(null)
  const [uploading, setUploading] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<AccountDoc | null>(null)
  const [deleting, startDelete] = useTransition()
  const inputRef = useRef<HTMLInputElement>(null)
  const touchX = useRef<number | null>(null)

  const total = documents.length
  const current = viewIndex !== null ? documents[viewIndex] : null

  const go = (dir: 1 | -1) =>
    setViewIndex((i) => (i === null || total === 0 ? i : (i + dir + total) % total))

  useEffect(() => {
    if (viewIndex === null) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setViewIndex(null)
      if (e.key === 'ArrowRight') go(1)
      if (e.key === 'ArrowLeft') go(-1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewIndex, total])

  // Close the viewer if its picture disappears (e.g. after delete)
  useEffect(() => {
    if (viewIndex !== null && viewIndex >= total) setViewIndex(total > 0 ? total - 1 : null)
  }, [total, viewIndex])

  const handleFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return
    const files = Array.from(fileList)
    setError(null)
    if (total + files.length > MAX_DOCS) {
      setError(`You can keep up to ${MAX_DOCS} pictures per account.`)
      if (inputRef.current) inputRef.current.value = ''
      return
    }
    const supabase = createClient()
    const failed: string[] = []
    for (let i = 0; i < files.length; i++) {
      const file = files[i]
      setUploading(files.length > 1 ? `Uploading ${i + 1} of ${files.length}…` : 'Uploading…')
      try {
        if (!file.type.startsWith('image/')) throw new Error('Not an image')
        const blob = await compressImage(file)
        const path = `${accountId}/${crypto.randomUUID()}.jpg`
        const { error: upErr } = await supabase.storage
          .from(BUCKET)
          .upload(path, blob, { contentType: 'image/jpeg', upsert: false })
        if (upErr) throw upErr
        const res = await registerAccountDocument(accountId, path, file.name, blob.size)
        if (!res.success) throw new Error(res.error)
      } catch (e) {
        console.error('Upload failed:', e)
        failed.push(file.name)
      }
    }
    setUploading(null)
    if (inputRef.current) inputRef.current.value = ''
    if (failed.length > 0) setError(`Could not upload: ${failed.join(', ')}`)
  }

  const confirmDelete = () => {
    if (!deleteTarget) return
    const target = deleteTarget
    startDelete(async () => {
      const res = await deleteAccountDocument(target.id, accountId)
      setDeleteTarget(null)
      if (!res.success) setError(res.error)
    })
  }

  const viewer = current && (
    <div
      className="fixed inset-0 z-[60] bg-black/95 flex flex-col"
      onClick={() => setViewIndex(null)}
    >
      <div className="flex items-center justify-between px-4 py-3 text-white shrink-0" onClick={(e) => e.stopPropagation()}>
        <span className="text-sm font-semibold tnum">{(viewIndex ?? 0) + 1} / {total}</span>
        <div className="flex items-center gap-1 text-sm font-semibold">
          <a href={current.url} target="_blank" rel="noreferrer" className="px-3 py-2 text-white/80 hover:text-white">
            Open
          </a>
          {editable && (
            <button
              type="button"
              onClick={() => { setDeleteTarget(current); setViewIndex(null) }}
              className="px-3 py-2 text-red-300 hover:text-red-200"
            >
              Delete
            </button>
          )}
          <button type="button" onClick={() => setViewIndex(null)} className="px-3 py-2 text-white/80 hover:text-white">
            Close
          </button>
        </div>
      </div>
      <div
        className="relative flex-1 min-h-0 flex items-center justify-center px-2 pb-4"
        onTouchStart={(e) => { touchX.current = e.touches[0].clientX }}
        onTouchEnd={(e) => {
          if (touchX.current === null) return
          const dx = e.changedTouches[0].clientX - touchX.current
          touchX.current = null
          if (Math.abs(dx) > 60 && total > 1) go(dx < 0 ? 1 : -1)
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={current.url}
          alt={current.name}
          className="max-h-full max-w-full object-contain select-none"
          onClick={(e) => e.stopPropagation()}
        />
        {total > 1 && (
          <>
            <button
              type="button"
              aria-label="Previous"
              onClick={(e) => { e.stopPropagation(); go(-1) }}
              className="hidden sm:flex absolute left-3 top-1/2 -translate-y-1/2 w-11 h-11 items-center justify-center rounded-full bg-white/10 hover:bg-white/20 text-white"
            >
              <ChevronLeft size={22} />
            </button>
            <button
              type="button"
              aria-label="Next"
              onClick={(e) => { e.stopPropagation(); go(1) }}
              className="hidden sm:flex absolute right-3 top-1/2 -translate-y-1/2 w-11 h-11 items-center justify-center rounded-full bg-white/10 hover:bg-white/20 text-white"
            >
              <ChevronRight size={22} />
            </button>
          </>
        )}
      </div>
    </div>
  )

  /* ---------- view-only: compact strip under the account header ---------- */
  if (!editable) {
    return (
      <>
        <div className="no-print bg-white border-b border-[#E5E7EB]">
          <div className="max-w-5xl mx-auto w-full px-4 sm:px-6 py-3 flex items-center gap-3">
            <span className="text-xs font-semibold text-gray-500 shrink-0">
              Reference pictures
              <span className="text-gray-400 font-normal"> · {total}</span>
            </span>
            <div className="flex gap-2 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {documents.map((d, i) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => setViewIndex(i)}
                  className="relative shrink-0 w-12 h-12 rounded-lg overflow-hidden border border-[#E5E7EB] hover:border-[#131924] transition-colors"
                  title={`Page ${i + 1}`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={d.url} alt={`Page ${i + 1}`} loading="lazy" className="w-full h-full object-cover" />
                </button>
              ))}
            </div>
          </div>
        </div>
        {viewer}
      </>
    )
  }

  /* ---------- editable: grid + add tile, shown under the Remarks box ----- */
  return (
    <div>
      <label className="block text-sm font-medium text-gray-700 mb-1">Reference / document pictures</label>
      <p className="text-xs text-gray-400 mb-3">
        Add one picture per page. They are resized automatically. Up to {MAX_DOCS}.
      </p>

      {error && <p className="mb-3 text-sm text-red-600">{error}</p>}

      <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5">
        {documents.map((d, i) => (
          <button
            key={d.id}
            type="button"
            onClick={() => setViewIndex(i)}
            className="relative aspect-square rounded-xl overflow-hidden border border-[#E5E7EB] hover:border-[#131924] transition-colors"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={d.url} alt={`Page ${i + 1}`} loading="lazy" className="w-full h-full object-cover" />
            <span className="absolute bottom-1 left-1 bg-black/60 text-white text-[10px] font-bold rounded px-1.5 py-0.5 tnum">
              {i + 1}
            </span>
          </button>
        ))}

        {total < MAX_DOCS && (
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={Boolean(uploading)}
            className="aspect-square rounded-xl border-2 border-dashed border-[#D1D5DB] text-gray-500 hover:border-[#131924] hover:text-[#131924] transition-colors flex flex-col items-center justify-center gap-1 text-xs font-semibold disabled:opacity-60"
          >
            {uploading ? (
              <>
                <Loader2 size={20} className="animate-spin" />
                <span className="px-1 text-center leading-tight">{uploading}</span>
              </>
            ) : (
              <>
                <Plus size={20} />
                Add picture
              </>
            )}
          </button>
        )}
      </div>

      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => handleFiles(e.target.files)}
      />

      {viewer}

      <ConfirmModal
        isOpen={Boolean(deleteTarget)}
        onClose={() => { if (!deleting) setDeleteTarget(null) }}
        onConfirm={confirmDelete}
        isLoading={deleting}
        isDestructive
        title="Delete picture"
        confirmText="Delete picture"
        description="This picture will be permanently removed from the account."
      />
    </div>
  )
}
