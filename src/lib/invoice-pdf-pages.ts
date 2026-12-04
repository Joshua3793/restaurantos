// src/lib/invoice-pdf-pages.ts
//
// Long PDF invoices: when one read of the whole PDF runs out of room (the answer
// is cut off — "truncated"), the scan splits the PDF into single pages, reads
// each on its own, and stitches the lines back together in page order. Same
// fallback photo invoices already get, one page per photo.
//
// Splitting uses pdf-lib (already a dependency, pure JS). The stitching is pure
// and unit-tested; nothing here calls Claude.

import { PDFDocument } from 'pdf-lib'
import type { OcrResult } from './invoice-ocr'

export interface PageRange { start: number; end: number }  // 0-based, end exclusive

/** [0,size), [size,2·size), … covering pageCount pages. */
export function chunkPageRanges(pageCount: number, size = 1): PageRange[] {
  const n = Math.max(0, Math.floor(pageCount))
  const step = Math.max(1, Math.floor(size))
  const out: PageRange[] = []
  for (let s = 0; s < n; s += step) out.push({ start: s, end: Math.min(n, s + step) })
  return out
}

/** Split a PDF into small PDFs of `size` pages each, in page order. */
export async function splitPdf(pdf: Buffer | Uint8Array, size = 1): Promise<Array<PageRange & { bytes: Buffer }>> {
  const src = await PDFDocument.load(pdf, { ignoreEncryption: true })
  const ranges = chunkPageRanges(src.getPageCount(), size)
  const out: Array<PageRange & { bytes: Buffer }> = []
  for (const r of ranges) {
    const doc = await PDFDocument.create()
    const idx = Array.from({ length: r.end - r.start }, (_, i) => r.start + i)
    const pages = await doc.copyPages(src, idx)
    for (const p of pages) doc.addPage(p)
    out.push({ ...r, bytes: Buffer.from(await doc.save()) })
  }
  return out
}

export interface ChunkOutcome {
  range: PageRange
  /** null = this chunk could not be read. */
  result: OcrResult | null
}

const IDENTITY = ['supplierName', 'invoiceNumber', 'invoiceDate', 'poNumber', 'documentType'] as const
const MONEY = [
  'subtotal', 'discount', 'fuelSurcharge', 'freight', 'minimumOrderFee',
  'gst', 'hst', 'pst', 'total',
] as const

/**
 * Stitch per-chunk reads into one invoice.
 *  • lines: every chunk's lines, in page order; bbox.page shifted to the page
 *    in the whole PDF (each chunk numbers its own pages from 0).
 *  • identity (supplier, number, date, PO, credit memo?): the FIRST chunk that
 *    has it — headers print on page 1.
 *  • money (totals, taxes, fees, other charges): the LAST chunk that has it —
 *    the summary block prints on the last page.
 *  • unreadPages: 1-based page numbers of chunks that failed.
 * Returns null when no chunk could be read.
 */
export function mergeChunkResults(chunks: ChunkOutcome[]): OcrResult | null {
  const ordered = [...chunks].sort((a, b) => a.range.start - b.range.start)
  const ok = ordered.filter((c): c is ChunkOutcome & { result: OcrResult } => c.result != null)
  if (ok.length === 0) return null

  const unreadPages: number[] = []
  for (const c of ordered) {
    if (c.result == null) for (let p = c.range.start; p < c.range.end; p++) unreadPages.push(p + 1)
  }

  const merged: OcrResult = {
    supplierName: null, invoiceNumber: null, invoiceDate: null, poNumber: null,
    subtotal: null, discount: null, fuelSurcharge: null, freight: null, minimumOrderFee: null,
    gst: null, hst: null, pst: null, otherCharges: [], total: null,
    formatNotes: null, documentType: null,
    lineItems: [], pageRotations: [],
  }
  const m = merged as unknown as Record<string, unknown>
  for (const { result } of ok) {
    const r = result as unknown as Record<string, unknown>
    for (const k of IDENTITY) if (m[k] == null && r[k] != null) m[k] = r[k]
    if (merged.formatNotes == null && result.formatNotes != null) merged.formatNotes = result.formatNotes
  }
  for (const { result } of [...ok].reverse()) {
    const r = result as unknown as Record<string, unknown>
    for (const k of MONEY) if (m[k] == null && r[k] != null) m[k] = r[k]
    if (merged.otherCharges.length === 0 && result.otherCharges?.length) merged.otherCharges = result.otherCharges
  }
  for (const c of ordered) {
    const pages = c.range.end - c.range.start
    if (!c.result) {
      for (let i = 0; i < pages; i++) merged.pageRotations.push(0)
      continue
    }
    for (const li of c.result.lineItems) {
      merged.lineItems.push(li.bbox ? { ...li, bbox: { ...li.bbox, page: li.bbox.page + c.range.start } } : li)
    }
    for (let i = 0; i < pages; i++) merged.pageRotations.push(c.result.pageRotations?.[i] ?? 0)
  }
  if (unreadPages.length) merged.unreadPages = unreadPages
  return merged
}

/** Run `fn` over items with at most `limit` in flight; results in input order. */
export async function mapLimited<T, R>(items: T[], limit: number, fn: (t: T, i: number) => Promise<R>): Promise<PromiseSettledResult<R>[]> {
  const out: PromiseSettledResult<R>[] = new Array(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const i = next++
      try { out[i] = { status: 'fulfilled', value: await fn(items[i], i) } }
      catch (reason) { out[i] = { status: 'rejected', reason } }
    }
  }
  await Promise.all(Array.from({ length: Math.min(Math.max(1, limit), items.length) }, worker))
  return out
}
