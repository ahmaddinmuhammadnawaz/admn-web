import type { ByteSink } from './zip'

// Where the backup bytes go while the zip is being built.
//  - "disk":   Chromebook / desktop Chrome or Edge. The user picks a file and we
//              stream straight into it, so backup size is not limited by memory.
//  - "memory": phones and other browsers. Bytes are gathered into Blobs, which
//              browsers can keep on disk instead of in RAM. The user saves or
//              shares the finished file afterwards.

export type BackupSink = ByteSink & {
  kind: 'disk' | 'memory'
  fileName: string
  /** Finishes writing and returns the saved file so it can be re-checked. */
  close(): Promise<File>
  /** Throws away a half-written backup. */
  abort(): Promise<void>
}

type WritableLike = {
  write(data: Uint8Array): Promise<void>
  close(): Promise<void>
  abort(): Promise<void>
}
type HandleLike = {
  createWritable(): Promise<WritableLike>
  getFile(): Promise<File>
}
type PickerFn = (opts: {
  suggestedName: string
  types: { description: string; accept: Record<string, string[]> }[]
}) => Promise<HandleLike>

const FLUSH_BYTES = 32 * 1024 * 1024

/**
 * IMPORTANT: call this directly inside the click handler, before any other
 * `await`. The browser only shows the "save as" dialog while the tap/click is
 * still fresh. Throws an AbortError if the user cancels the dialog.
 */
export async function createBackupSink(fileName: string): Promise<BackupSink> {
  const picker = (window as unknown as { showSaveFilePicker?: PickerFn }).showSaveFilePicker
  if (typeof picker === 'function') {
    const handle = await picker.call(window, {
      suggestedName: fileName,
      types: [{ description: 'Zip archive', accept: { 'application/zip': ['.zip'] } }],
    })
    const writable = await handle.createWritable()
    return {
      kind: 'disk',
      fileName,
      write: (chunk) => writable.write(chunk),
      close: async () => {
        await writable.close()
        return handle.getFile()
      },
      abort: async () => {
        try {
          await writable.abort()
        } catch {
          /* already closed */
        }
      },
    }
  }

  const blobs: Blob[] = []
  let pending: Uint8Array[] = []
  let pendingBytes = 0
  return {
    kind: 'memory',
    fileName,
    write: async (chunk) => {
      pending.push(chunk)
      pendingBytes += chunk.length
      if (pendingBytes >= FLUSH_BYTES) {
        blobs.push(new Blob(pending as BlobPart[]))
        pending = []
        pendingBytes = 0
      }
    },
    close: async () => {
      const blob = new Blob([...blobs, ...(pending as BlobPart[])], { type: 'application/zip' })
      return new File([blob], fileName, { type: 'application/zip' })
    },
    abort: async () => {
      blobs.length = 0
      pending = []
      pendingBytes = 0
    },
  }
}

/** Share sheet on phones, normal download elsewhere. Needs a fresh tap. */
export async function deliverFile(file: File): Promise<void> {
  const nav = navigator as Navigator & {
    canShare?: (d: { files: File[] }) => boolean
    share?: (d: { files: File[]; title?: string }) => Promise<void>
  }
  if (nav.canShare && nav.share && nav.canShare({ files: [file] })) {
    try {
      await nav.share({ title: 'Backup', files: [file] })
      return
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return
      // fall through to a normal download
    }
  }
  const url = URL.createObjectURL(file)
  const a = document.createElement('a')
  a.href = url
  a.download = file.name
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
