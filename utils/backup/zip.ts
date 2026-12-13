// Minimal, dependency-free ZIP support for backups.
//
// Why our own writer? Backup pictures are already JPEG, so compression gains
// nothing. A "stored" (uncompressed) zip with exact sizes and CRCs in every
// header is simple, opens in any unzip tool, and — most importantly — lets us
// re-open the saved file afterwards and prove every byte is what we wrote,
// reading one entry at a time (no need to hold the whole file in memory).
//
// Limits: total size < 4 GB and < 65,535 files (classic zip, no zip64).

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < data.length; i++) {
    c = (CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8)) >>> 0
  }
  return (c ^ 0xffffffff) >>> 0
}

function dosDateTime(d: Date) {
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()
  return { time: time & 0xffff, date: date & 0xffff }
}

export interface ByteSink {
  write(chunk: Uint8Array): Promise<void>
}

export type ZipEntryInfo = {
  name: string
  size: number
  crc: number
  offset: number
  /** Only set when reading: 0 = stored, 8 = deflate (zips re-saved by other programs). */
  method?: number
  /** Only set when reading: size inside the zip (differs from `size` when compressed). */
  csize?: number
}

const MAX_ZIP_BYTES = 0xffffffff - 1024 * 1024
const MAX_ENTRIES = 65000

export class StoredZipWriter {
  readonly entries: ZipEntryInfo[] = []
  private offset = 0
  private readonly sink: ByteSink
  private readonly enc = new TextEncoder()
  private readonly stamp = dosDateTime(new Date())

  constructor(sink: ByteSink) {
    this.sink = sink
  }

  get bytesWritten() {
    return this.offset
  }

  async addFile(name: string, data: Uint8Array): Promise<ZipEntryInfo> {
    if (this.entries.length >= MAX_ENTRIES) {
      throw new Error('Too many files for one zip (limit about 65,000).')
    }
    if (this.offset + data.length + 1024 * 1024 > MAX_ZIP_BYTES) {
      throw new Error('The backup is larger than 4 GB, which this zip format cannot hold.')
    }
    const nameBytes = this.enc.encode(name)
    const crc = crc32(data)
    const header = new Uint8Array(30 + nameBytes.length)
    const v = new DataView(header.buffer)
    v.setUint32(0, 0x04034b50, true) // local file header
    v.setUint16(4, 20, true) // version needed
    v.setUint16(6, 0x0800, true) // UTF-8 names
    v.setUint16(8, 0, true) // method: stored
    v.setUint16(10, this.stamp.time, true)
    v.setUint16(12, this.stamp.date, true)
    v.setUint32(14, crc, true)
    v.setUint32(18, data.length, true)
    v.setUint32(22, data.length, true)
    v.setUint16(26, nameBytes.length, true)
    v.setUint16(28, 0, true)
    header.set(nameBytes, 30)

    const info: ZipEntryInfo = { name, size: data.length, crc, offset: this.offset }
    await this.sink.write(header)
    await this.sink.write(data)
    this.offset += header.length + data.length
    this.entries.push(info)
    return info
  }

  /** Writes the central directory. Call once, after the last addFile. */
  async finish(): Promise<void> {
    const cdStart = this.offset
    let cdSize = 0
    for (const e of this.entries) {
      const nameBytes = this.enc.encode(e.name)
      const rec = new Uint8Array(46 + nameBytes.length)
      const v = new DataView(rec.buffer)
      v.setUint32(0, 0x02014b50, true) // central directory header
      v.setUint16(4, 20, true) // version made by
      v.setUint16(6, 20, true) // version needed
      v.setUint16(8, 0x0800, true)
      v.setUint16(10, 0, true)
      v.setUint16(12, this.stamp.time, true)
      v.setUint16(14, this.stamp.date, true)
      v.setUint32(16, e.crc, true)
      v.setUint32(20, e.size, true)
      v.setUint32(24, e.size, true)
      v.setUint16(28, nameBytes.length, true)
      v.setUint32(42, e.offset, true)
      rec.set(nameBytes, 46)
      await this.sink.write(rec)
      cdSize += rec.length
    }
    const eocd = new Uint8Array(22)
    const v = new DataView(eocd.buffer)
    v.setUint32(0, 0x06054b50, true)
    v.setUint16(8, this.entries.length, true)
    v.setUint16(10, this.entries.length, true)
    v.setUint32(12, cdSize, true)
    v.setUint32(16, cdStart, true)
    await this.sink.write(eocd)
    this.offset = cdStart + cdSize + eocd.length
  }
}

// ---------------------------------------------------------------------------
// Reading back (used to verify the saved file)
// ---------------------------------------------------------------------------

export async function readCentralDirectory(file: Blob): Promise<ZipEntryInfo[]> {
  if (file.size < 22) throw new Error('file is too small to be a zip')
  // The end-of-zip record is the last 22 bytes, unless the zip carries a comment
  // (some programs add one), so search backwards through the last 64 KB.
  const tailStart = Math.max(0, file.size - 65557)
  const tailBuf = await file.slice(tailStart).arrayBuffer()
  const tail = new DataView(tailBuf)
  let eocd = -1
  for (let i = tailBuf.byteLength - 22; i >= 0; i--) {
    if (tail.getUint32(i, true) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new Error('end of zip not found')
  const total = tail.getUint16(eocd + 10, true)
  const cdSize = tail.getUint32(eocd + 12, true)
  const cdOffset = tail.getUint32(eocd + 16, true)
  if (total === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    throw new Error('zip64 files are not supported')
  }
  const buf = await file.slice(cdOffset, cdOffset + cdSize).arrayBuffer()
  const v = new DataView(buf)
  const dec = new TextDecoder()
  const out: ZipEntryInfo[] = []
  let p = 0
  for (let i = 0; i < total; i++) {
    if (p + 46 > buf.byteLength || v.getUint32(p, true) !== 0x02014b50) {
      throw new Error('central directory is damaged')
    }
    const method = v.getUint16(p + 10, true)
    const crc = v.getUint32(p + 16, true)
    const csize = v.getUint32(p + 20, true)
    const usize = v.getUint32(p + 24, true)
    const nameLen = v.getUint16(p + 28, true)
    const extraLen = v.getUint16(p + 30, true)
    const commentLen = v.getUint16(p + 32, true)
    const offset = v.getUint32(p + 42, true)
    if (method !== 0 && method !== 8) throw new Error(`unsupported compression method ${method}`)
    if (method === 0 && csize !== usize) throw new Error('inconsistent entry sizes')
    const name = dec.decode(new Uint8Array(buf, p + 46, nameLen))
    out.push({ name, size: usize, crc, offset, method, csize })
    p += 46 + nameLen + extraLen + commentLen
  }
  return out
}

async function inflateRaw(bytes: Uint8Array): Promise<Uint8Array> {
  type DS = new (format: string) => { readable: ReadableStream<Uint8Array>; writable: WritableStream<Uint8Array> }
  const Ctor = (globalThis as unknown as { DecompressionStream?: DS }).DecompressionStream
  if (!Ctor) {
    throw new Error('This browser cannot open compressed zips. Use the original backup file, or a newer browser.')
  }
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new Ctor('deflate-raw'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

export async function readEntryData(file: Blob, e: ZipEntryInfo): Promise<Uint8Array | null> {
  try {
    const h = new DataView(await file.slice(e.offset, e.offset + 30).arrayBuffer())
    if (h.byteLength < 30 || h.getUint32(0, true) !== 0x04034b50) return null
    const start = e.offset + 30 + h.getUint16(26, true) + h.getUint16(28, true)
    const stored = e.method === 8 ? (e.csize ?? 0) : e.size
    let bytes: Uint8Array = new Uint8Array(await file.slice(start, start + stored).arrayBuffer())
    if (bytes.length !== stored) return null
    if (e.method === 8) bytes = await inflateRaw(bytes)
    return bytes.length === e.size ? bytes : null
  } catch {
    return null
  }
}

/**
 * Re-opens the saved file and checks every expected entry: it must exist, have
 * the same size and CRC, and its bytes on disk must still match the CRC.
 * `checkData` can add an extra per-file check (we use it for SHA-256).
 * Returns a list of problems; an empty list means the file is good.
 */
export async function verifyZipContents(
  file: Blob,
  expected: { name: string; size: number; crc: number }[],
  checkData?: (name: string, data: Uint8Array) => Promise<string | null>,
  onProgress?: (done: number, total: number) => void,
  entries?: ZipEntryInfo[]
): Promise<string[]> {
  const problems: string[] = []
  const add = (m: string) => {
    if (problems.length < 50) problems.push(m)
  }
  let central: ZipEntryInfo[]
  try {
    central = entries ?? (await readCentralDirectory(file))
  } catch (e) {
    return [`The saved file is not a valid zip: ${e instanceof Error ? e.message : String(e)}`]
  }
  const byName = new Map(central.map((e) => [e.name, e]))
  if (central.length !== expected.length) {
    add(`The saved zip lists ${central.length} files but ${expected.length} were written.`)
  }
  let done = 0
  for (const exp of expected) {
    const found = byName.get(exp.name)
    if (!found) {
      add(`Missing from saved file: ${exp.name}`)
      continue
    }
    if (found.size !== exp.size || found.crc !== exp.crc) {
      add(`Saved entry differs from what was written: ${exp.name}`)
      continue
    }
    const data = await readEntryData(file, found)
    if (!data || crc32(data) !== exp.crc) {
      add(`Damaged in the saved file: ${exp.name}`)
      continue
    }
    if (checkData) {
      const msg = await checkData(exp.name, data)
      if (msg) add(msg)
    }
    done++
    onProgress?.(done, expected.length)
  }
  return problems
}
