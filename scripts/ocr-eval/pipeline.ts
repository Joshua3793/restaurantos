// OCR eval — runs the scanner on one invoice exactly the way the scan step
// does (src/app/api/invoices/sessions/[id]/process/route.ts), minus every
// database write: quick peek on the first page → learning-mode decision →
// all photos in ONE call (per-page fallback if that truncates) → each PDF on
// its own → first-wins header merge. Mirrors the route as of #225 (learning count by supplier id); if the
// route's OCR steps change, change this too.
import {
  extractInvoiceFromImages, extractInvoiceFromPdf, extractInvoiceFromCsv, quickExtractMeta,
  type OcrResult, type OcrLineItem,
} from '@/lib/invoice-ocr'
import { loadBuffer } from '@/lib/invoice-files'
import { LEARNING_MIN_APPROVED } from '@/lib/invoice/scan-supplier'
import type { EvalSession, EvalFile } from './db'

export interface PipelineOutput {
  meta: Partial<OcrResult>
  lineItems: OcrLineItem[]
  learning: boolean
  perPageFallback: boolean
  fileErrors: string[]
}

function isImage(fileType: string, fileName: string): boolean {
  const ft = fileType.toLowerCase()
  return ft.startsWith('image/') || /\.(jpe?g|png|webp|gif|heic|heif)$/i.test(fileName)
}

/** Copy of the route's mergeResult: first non-null value wins. */
export function mergeResult(result: OcrResult, meta: Partial<OcrResult>) {
  const keys = ['supplierName', 'invoiceDate', 'invoiceNumber', 'poNumber', 'subtotal', 'discount',
    'fuelSurcharge', 'freight', 'minimumOrderFee', 'gst', 'hst', 'pst', 'total', 'formatNotes'] as const
  for (const k of keys) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if ((meta as any)[k] == null && (result as any)[k] != null) (meta as any)[k] = (result as any)[k]
  }
}

/** The route's header merge for per-page results: identity from the first page, money from the last. */
export function mergePages(results: OcrResult[], meta: Partial<OcrResult>) {
  const identity: Partial<OcrResult> = {}
  for (const r of results) mergeResult(r, identity)
  const money: Partial<OcrResult> = {}
  for (const r of [...results].reverse()) mergeResult(r, money)
  mergeResult({
    ...(money as OcrResult),
    supplierName: identity.supplierName ?? null,
    invoiceNumber: identity.invoiceNumber ?? null,
    invoiceDate: identity.invoiceDate ?? null,
    poNumber: identity.poNumber ?? null,
    lineItems: [],
  } as OcrResult, meta)
}

export async function runPipeline(s: EvalSession): Promise<PipelineOutput> {
  const files = s.files
  const fileErrors: string[] = []

  // Quick peek — the route runs it on every scan; its result only fills blank
  // header fields in the database, so here it is run for its cost and timing.
  try {
    const first = files[0]
    await quickExtractMeta(await loadBuffer(first), first.fileType, first.fileName)
  } catch (e) {
    fileErrors.push(`peek: ${e instanceof Error ? e.message : String(e)}`)
  }

  const learning = s.approvedCount < LEARNING_MIN_APPROVED
  const meta: Partial<OcrResult> = {}
  let lineItems: OcrLineItem[] = []
  let perPageFallback = false

  const imageFiles = files.filter(f => isImage(f.fileType, f.fileName))
  const otherFiles = files.filter(f => !isImage(f.fileType, f.fileName))

  if (imageFiles.length > 0) {
    const payloads = await Promise.all(imageFiles.map(async (f: EvalFile) => {
      const buf = await loadBuffer(f)
      const ft = f.fileType.toLowerCase()
      return {
        base64: buf.toString('base64'),
        mediaType: (ft === 'image/png' ? 'image/png' : ft === 'image/webp' ? 'image/webp' : 'image/jpeg') as 'image/jpeg' | 'image/png' | 'image/webp',
      }
    }))
    try {
      const result = await extractInvoiceFromImages(payloads, s.supplierName, learning, s.savedFormatNotes)
      mergeResult(result, meta)
      lineItems = [...lineItems, ...result.lineItems]
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (imageFiles.length > 1 && /truncated/i.test(msg)) {
        perPageFallback = true
        const pageIndexById = new Map(files.map((f, idx) => [f.id, idx]))
        const settled = await Promise.allSettled(
          payloads.map(p => extractInvoiceFromImages([p], s.supplierName, learning, s.savedFormatNotes)),
        )
        const ok: OcrResult[] = []
        settled.forEach((r, i) => {
          if (r.status === 'fulfilled') {
            const page = pageIndexById.get(imageFiles[i].id) ?? i
            for (const li of r.value.lineItems) if (li.bbox) li.bbox.page = page
            ok.push(r.value)
            lineItems = [...lineItems, ...r.value.lineItems]
          } else {
            fileErrors.push(`page ${i + 1}: ${r.reason instanceof Error ? r.reason.message : String(r.reason)}`)
          }
        })
        if (ok.length === 0) throw new Error(`per-page fallback failed for all pages: ${fileErrors.join('; ')}`)
        mergePages(ok, meta)
      } else {
        throw err
      }
    }
  }

  if (otherFiles.length > 0) {
    const settled = await Promise.allSettled(otherFiles.map(async (f) => {
      const buf = await loadBuffer(f)
      const ft = f.fileType.toLowerCase()
      return (ft === 'text/csv' || f.fileName.endsWith('.csv'))
        ? extractInvoiceFromCsv(buf.toString('utf-8'))
        : extractInvoiceFromPdf(buf, s.supplierName, learning, s.savedFormatNotes)
    }))
    settled.forEach((r, i) => {
      if (r.status === 'fulfilled') {
        mergeResult(r.value, meta)
        lineItems = [...lineItems, ...r.value.lineItems]
      } else {
        fileErrors.push(`${otherFiles[i].fileName}: ${r.reason instanceof Error ? r.reason.message : String(r.reason)}`)
      }
    })
    if (lineItems.length === 0 && fileErrors.length > 0) throw new Error(fileErrors.join('; '))
  }

  return { meta, lineItems, learning, perPageFallback, fileErrors }
}

/**
 * What the live app actually got: the stored scanner results of every file,
 * merged the way the route merged them. A combined photo call is stored on page
 * 1 only; a per-page fallback stores one result per page.
 */
export function liveOutput(s: EvalSession): PipelineOutput {
  const stored: OcrResult[] = []
  for (const f of s.files) {
    if (!f.ocrRawJson) continue
    const r = JSON.parse(f.ocrRawJson) as OcrResult
    if (!Array.isArray(r.lineItems)) r.lineItems = []
    stored.push(r)
  }
  const meta: Partial<OcrResult> = {}
  const imagesWithRaw = s.files.filter(f => f.ocrRawJson && isImage(f.fileType, f.fileName)).length
  if (imagesWithRaw > 1) mergePages(stored, meta)
  else for (const r of stored) mergeResult(r, meta)
  return {
    meta,
    lineItems: stored.flatMap(r => r.lineItems),
    learning: false,
    perPageFallback: imagesWithRaw > 1,
    fileErrors: [],
  }
}
