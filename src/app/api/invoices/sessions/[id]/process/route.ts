import { NextRequest, NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import fs from 'fs'
import path from 'path'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { extractInvoiceFromImages, extractInvoiceFromPdf, extractInvoiceFromCsv, quickExtractMeta, normalizePageRotation } from '@/lib/invoice-ocr'
import { matchLineItems } from '@/lib/invoice-matcher'
import { matchSupplierByName } from '@/lib/supplier-matcher'
import { canonicalSupplierName } from '@/lib/supplier-offers'
import { loadBuffer } from '@/lib/invoice-files'
import { UPLOAD_NEVER_FINISHED } from '@/lib/invoices/inbox-items'
import { peekPatch, approvedFromSupplierWhere, LEARNING_MIN_APPROVED } from '@/lib/invoice/scan-supplier'
import type { OcrResult } from '@/lib/invoice-ocr'
import type { PeekMeta } from '@/lib/invoice-grouping'
import { cleanIsoDay } from '@/lib/invoice-date-check'
import { findDuplicate, duplicateNote, DUPLICATE_STATUSES } from '@/lib/invoice/duplicate-check'
import {
  scanStart, unreadPagesNote, joinScanNotes,
  SCAN_FAILED, SCAN_ALREADY_RUNNING, SCAN_ALREADY_READING_CODE, CREDIT_MEMO_NOTE,
} from '@/lib/invoice/scan-notes'
import { parseStoredRead, planRetryRead, type RetryPlan } from '@/lib/invoice/scan-retry'

export const dynamic = 'force-dynamic'

function hasAnthropicKey(): boolean {
  if (process.env.ANTHROPIC_API_KEY) return true
  try {
    const raw = fs.readFileSync(path.resolve(process.cwd(), '.env'), 'utf-8')
    return /^ANTHROPIC_API_KEY=["']?.+/m.test(raw)
  } catch { return false }
}

// Allow up to 300s for OCR — large invoices (100+ items) generate 30–40k output tokens
// which can take 90–150s to stream. 120s was too tight and caused silent function kills.
export const maxDuration = 300

// POST /api/invoices/sessions/[id]/process
export async function POST(_req: NextRequest, { params }: { params: { id: string } }) {
  try { await requireSession() }
  catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
    throw e
  }
  const session = await prisma.invoiceSession.findUnique({
    where: { id: params.id },
    include: {
      files: {
        select: { id: true, fileName: true, fileType: true, fileUrl: true, ocrStatus: true, ocrRawJson: true, peekMeta: true },
        orderBy: { createdAt: 'asc' },
      },
    },
  })
  if (!session) return NextResponse.json({ error: 'Session not found' }, { status: 404 })

  // A batch (>1 file registered, not yet sorted) becomes invoices ONLY via
  // /split. Running OCR here would read every photo as pages of one invoice.
  if (session.status === 'GROUPING') {
    return NextResponse.json(
      { error: "This batch hasn't been sorted yet — open it and confirm the invoices first" },
      { status: 409 },
    )
  }

  // Nothing to read: an upload whose photos never arrived (created, then the
  // upload failed or the screen closed). Refuse BEFORE the retry reset below —
  // flipping it to PROCESSING here would leave it spinning until the sweeper
  // flips it back, forever. The inbox offers Delete for these instead.
  if (session.files.length === 0) {
    return NextResponse.json({ error: UPLOAD_NEVER_FINISHED }, { status: 400 })
  }

  // Refuse a second start while a read is underway (double tap, Retry pressed
  // during a slow scan) — two reads would each write a full set of lines.
  const startable = scanStart(session.status, session.files.map(f => f.ocrStatus))
  if (startable === 'running') {
    return NextResponse.json({ error: SCAN_ALREADY_RUNNING, code: SCAN_ALREADY_READING_CODE }, { status: 409 })
  }
  if (startable === 'not-startable') {
    return NextResponse.json({ error: `This invoice is ${session.status} — there is nothing to read` }, { status: 409 })
  }

  // Which files this run would read. First time: the pending ones. On Retry of
  // an ERROR session the run covers EVERY file — the save below replaces all of
  // the invoice's lines, so a retry that read only the failed pages would wipe
  // the good ones. A file whose read is stored is reused (src/lib/invoice/scan-retry.ts);
  // pending, failed, stranded-mid-read or unreadable ones are read again.
  const retrying = session.status === 'ERROR'
  const storedReads = new Map(session.files.map(f => [f.id, parseStoredRead(f.ocrRawJson)]))
  const retryPlan: RetryPlan | null = retrying
    ? planRetryRead(session.files.map(f => ({ id: f.id, ocrStatus: f.ocrStatus, hasStoredRead: storedReads.get(f.id) != null })))
    : null
  const wouldRead = retryPlan
    ? session.files.filter(f => retryPlan.read.includes(f.id))
    : session.files.filter(f => f.ocrStatus === 'PENDING')
  if (wouldRead.some(f => !f.ocrRawJson) && !hasAnthropicKey()) {
    await prisma.invoiceSession.update({
      where: { id: params.id },
      data: { status: 'ERROR', errorMessage: 'ANTHROPIC_API_KEY is not configured.' },
    })
    return NextResponse.json({ error: 'ANTHROPIC_API_KEY is not configured.' }, { status: 503 })
  }

  // ── Claim the session — ONE conditional write, before the slow peek ──────
  // The write only lands if the row is exactly as read above (same status, same
  // updatedAt). Two racing requests: Postgres serialises the two updates on the
  // row, the second re-checks updatedAt (just bumped by the first) and matches
  // nothing → 409. A request arriving after the claim committed sees its files
  // mid-read (scanStart → 'running') → 409. The claim marks the files mid-read
  // in the same transaction, so "claimed" is never half-written.
  let claimedIds: string[]
  try {
    claimedIds = await prisma.$transaction(async tx => {
      const won = await tx.invoiceSession.updateMany({
        where: { id: params.id, status: session.status, updatedAt: session.updatedAt },
        data: { status: 'PROCESSING', ...(retrying ? { errorMessage: null } : {}) },
      })
      if (won.count === 0) throw new ClaimLost()
      if (retryPlan) {
        // Retry claims EVERY file of the invoice (read above) — COMPLETE ones
        // included, so a run that failed after its pages were read (matching,
        // saving, a timeout) is recoverable. Covers PROCESSING too: a serverless
        // kill can strand files there with no other reclaim path — the
        // stale-session sweeper flips the session to ERROR after 7 min, then
        // this runs. Files are marked mid-read in the same transaction as the
        // session claim, so a second start still sees 'running' → 409.
        const ids = session.files.map(f => f.id)
        await tx.invoiceFile.updateMany({
          where: { sessionId: params.id, id: { in: ids } },
          data: { ocrStatus: 'PROCESSING' },
        })
        return ids
      }
      const pending = await tx.invoiceFile.findMany({
        where: { sessionId: params.id, ocrStatus: 'PENDING' },
        select: { id: true },
      })
      if (pending.length === 0) throw new NothingPending()
      await tx.invoiceFile.updateMany({
        where: { id: { in: pending.map(f => f.id) }, ocrStatus: 'PENDING' },
        data: { ocrStatus: 'PROCESSING' },
      })
      return pending.map(f => f.id)
    })
  } catch (e) {
    if (e instanceof ClaimLost) return NextResponse.json({ error: SCAN_ALREADY_RUNNING, code: SCAN_ALREADY_READING_CODE }, { status: 409 })
    if (e instanceof NothingPending) return NextResponse.json({ error: 'No pending files to process' }, { status: 400 })
    throw e
  }

  // File order defines OCR page order — bbox.page indexes into this array, and the viewer
  // indexes session.files the same way. Keep all file queries ordered by createdAt asc
  // (inserts are sequential).
  const filesToProcess = await prisma.invoiceFile.findMany({
    where: { id: { in: claimedIds } },
    select: { id: true, fileName: true, fileType: true, fileUrl: true, ocrStatus: true, ocrRawJson: true, peekMeta: true },
    orderBy: { createdAt: 'asc' },
  })

  // The supplier this scan works with. `session` was read before the peek, so
  // it never sees the supplier the peek finds — everything below (learning
  // mode, saved layout notes, the OCR's supplier rules) reads THIS instead.
  // A supplier the person picked always wins; the peek only fills a blank.
  let scanSupplierName: string | null = session.supplierName

  // ── Quick peek: supplier / date / invoice # from the first file (OCR_QUICK_MODEL, Sonnet 4.6) ──
  // This runs before the full OCR so the session list shows identifiable info
  // (e.g. "Metro Foods · 08/05/2026") while Claude is still scanning line items.
  // The sorter already peeked every photo of a batch (InvoiceFile.peekMeta) —
  // reuse that read instead of paying for (and waiting on) a second one.
  const firstFile = filesToProcess[0]
  const storedPeek = firstFile?.peekMeta as unknown as PeekMeta | null
  const reusablePeek = storedPeek && !storedPeek.error &&
    (storedPeek.supplierName || storedPeek.invoiceDate || storedPeek.invoiceNumber)
  if (firstFile && reusablePeek) {
    const patch = peekPatch(session, { ...storedPeek, invoiceDate: cleanIsoDay(storedPeek.invoiceDate) })
    if (Object.keys(patch).length) {
      await prisma.invoiceSession.update({ where: { id: params.id }, data: patch })
      if (patch.supplierName) scanSupplierName = patch.supplierName
    }
  } else if (firstFile && hasAnthropicKey()) {
    try {
      const buf = await loadBuffer(firstFile)
      const quick = await quickExtractMeta(buf, firstFile.fileType, firstFile.fileName)
      const patch = peekPatch(session, quick)
      if (Object.keys(patch).length) {
        await prisma.invoiceSession.update({ where: { id: params.id }, data: patch })
        if (patch.supplierName) scanSupplierName = patch.supplierName
        console.log(`[process] Quick peek: supplier=${quick.supplierName}, date=${quick.invoiceDate}`)
      }
    } catch (err) {
      // Non-fatal — full OCR will fill in the blanks
      console.warn('[process] Quick peek failed (non-fatal):', err instanceof Error ? err.message : err)
    }
  }

  // The supplier's id: the session's own link, else the name the peek read
  // (same lookup the matcher and the layout-notes write below use).
  const scanSupplierId: string | null = session.supplierId
    ?? (scanSupplierName ? (await matchSupplierByName(scanSupplierName))?.supplierId ?? null : null)

  // Learning mode: supplier unknown or fewer than 3 approved invoices from this supplier.
  // Adds layout-discovery steps and more thinking (ocr-settings.ts). The bigger learning image applies only with OCR_IMAGE_RESIZE=legacy.
  // Counted by supplier id when known, so every spelling of one supplier adds up.
  const approvedWhere = approvedFromSupplierWhere(params.id, { supplierId: scanSupplierId, supplierName: scanSupplierName })
  const approvedCount = approvedWhere ? await prisma.invoiceSession.count({ where: approvedWhere }) : 0
  const isLearning = approvedCount < LEARNING_MIN_APPROVED
  if (isLearning) {
    console.log(`[process] Learning mode active (supplier: ${scanSupplierName ?? 'unknown'}, approved invoices: ${approvedCount})`)
  }

  // Layout notes saved by a previous learning-mode run for this supplier.
  let savedFormatNotes: string | null = null
  if (scanSupplierId) {
    const sup = await prisma.supplier.findUnique({
      where: { id: scanSupplierId },
      select: { ocrFormatNotes: true },
    })
    savedFormatNotes = sup?.ocrFormatNotes ?? null
  }

  // Pages that could not be read (1-based, position in the whole invoice) —
  // surfaced as a plain note so a dropped page never passes silently.
  const unreadPages: number[] = []
  const pageNumberById = new Map(session.files.map((f, idx) => [f.id, idx + 1]))
  // Plain notes for the review screen (unread PDF pages, credit memo, duplicate).
  const scanNotes: string[] = []

  try {
    // (Files were marked PROCESSING by the claim above.)
    const sessionMeta: Partial<OcrResult> = {}
    let allOcrItems: OcrResult['lineItems'] = []

    // loadBuffer imported from src/lib/invoice-files

    // First time: a claimed file with a stored read reuses it, the rest are
    // read. Retry: the plan decides (reuse / covered by a sibling's read / read).
    const toRead = (f: { id: string; ocrRawJson: string | null }) =>
      retryPlan ? retryPlan.read.includes(f.id) : !f.ocrRawJson
    const imageFiles  = filesToProcess.filter(f => toRead(f) && isImage(f.fileType, f.fileName))
    const nonImgFiles = filesToProcess.filter(f => toRead(f) && !isImage(f.fileType, f.fileName))
    const cachedFiles = filesToProcess.filter(f => retryPlan ? retryPlan.reuse.includes(f.id) : !!f.ocrRawJson)

    if (retryPlan && retryPlan.covered.length > 0) {
      await prisma.invoiceFile.updateMany({ where: { id: { in: retryPlan.covered } }, data: { ocrStatus: 'COMPLETE' } })
    }

    for (const file of cachedFiles) {
      try {
        const result = JSON.parse(file.ocrRawJson!) as OcrResult
        if (!Array.isArray(result.lineItems)) result.lineItems = []
        mergeResult(result, sessionMeta)
        allOcrItems = [...allOcrItems, ...result.lineItems]
        // A reused PDF read still names the pages it lost.
        if (retryPlan) {
          const lost = unreadPagesNote(result.unreadPages ?? [], session.files.length > 1 ? file.fileName : 'the PDF')
          if (lost) scanNotes.push(lost)
        }
        await prisma.invoiceFile.update({ where: { id: file.id }, data: { ocrStatus: 'COMPLETE' } })
      } catch (err) {
        console.error(`[process] Cached OCR JSON corrupt for ${file.fileName}:`, err)
        await prisma.invoiceFile.update({ where: { id: file.id }, data: { ocrStatus: 'PENDING' } })
      }
    }

    if (imageFiles.length > 0) {
      const imagePayloads = await Promise.all(
        imageFiles.map(async (f) => {
          const buf = await loadBuffer(f)
          const ft  = f.fileType.toLowerCase()
          return {
            base64:    buf.toString('base64'),
            mediaType: (ft === 'image/png' ? 'image/png' : ft === 'image/webp' ? 'image/webp' : 'image/jpeg') as 'image/jpeg' | 'image/png' | 'image/webp',
          }
        })
      )
      try {
        console.log(`[process] Sending ${imageFiles.length} image(s) in one Claude call`)
        const result = await extractInvoiceFromImages(imagePayloads, scanSupplierName, isLearning, savedFormatNotes)
        if (retryPlan) {
          // A retry may read only some of the photos: bbox.page indexes this
          // call's photos, the viewer indexes the whole invoice — re-index.
          const pageIndexById = new Map(session.files.map((f, idx) => [f.id, idx]))
          for (const li of result.lineItems) {
            const f = li.bbox ? imageFiles[li.bbox.page] : undefined
            if (li.bbox && f) li.bbox.page = pageIndexById.get(f.id) ?? li.bbox.page
          }
        }
        mergeResult(result, sessionMeta)
        allOcrItems = [...allOcrItems, ...result.lineItems]
        // Persist each page's upright rotation (index = position in imageFiles,
        // which is the page index Claude's bbox.page / pageRotations use).
        await Promise.all(imageFiles.map((f, i) =>
          prisma.invoiceFile.update({
            where: { id: f.id },
            data: {
              ocrStatus: 'COMPLETE',
              displayRotation: normalizePageRotation(result.pageRotations?.[i]),
              ...(i === 0 ? { ocrRawJson: JSON.stringify(result) } : {}),
            },
          })
        ))
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        // The combined call can blow the output-token budget on very long
        // invoices. Fall back to OCR-ing each page separately and merging —
        // each page alone fits comfortably in the budget.
        // Caveat: rows split across a page break (or reprinted under "continued"
        // headers) may come back duplicated/partial — the combined call deduped
        // these holistically.
        if (imageFiles.length > 1 && /truncated/i.test(msg)) {
          console.warn('[process] Combined image OCR truncated — falling back to per-page OCR')
          // The viewer indexes session.files[bbox.page], so re-index each
          // single-page result (which returns page: 0) to the file's position
          // in the full ordered session file list.
          const pageIndexById = new Map(session.files.map((f, idx) => [f.id, idx]))
          const pageResults = await Promise.allSettled(
            imagePayloads.map(p => extractInvoiceFromImages([p], scanSupplierName, isLearning, savedFormatNotes))
          )
          let anyOk = false
          const pageOcrResults: { page: number; result: OcrResult }[] = []
          for (const [i, r] of pageResults.entries()) {
            if (r.status === 'fulfilled') {
              anyOk = true
              const page = pageIndexById.get(imageFiles[i].id) ?? i
              for (const li of r.value.lineItems) {
                if (li.bbox) li.bbox.page = page
              }
              pageOcrResults.push({ page, result: r.value })
              allOcrItems = [...allOcrItems, ...r.value.lineItems]
              await prisma.invoiceFile.update({
                where: { id: imageFiles[i].id },
                data: {
                  ocrStatus: 'COMPLETE',
                  ocrRawJson: JSON.stringify(r.value),
                  // single-page result → rotation at index 0
                  displayRotation: normalizePageRotation(r.value.pageRotations?.[0]),
                },
              })
            } else {
              console.error(`[process] Per-page OCR failed for ${imageFiles[i].fileName}:`, r.reason)
              unreadPages.push(pageNumberById.get(imageFiles[i].id) ?? i + 1)
              await prisma.invoiceFile.update({
                where: { id: imageFiles[i].id },
                data: { ocrStatus: 'ERROR' },
              })
            }
          }
          if (!anyOk) {
            const firstReason = pageResults.find(r => r.status === 'rejected') as PromiseRejectedResult | undefined
            throw new Error(
              `Per-page OCR fallback failed for all pages: ${firstReason?.reason instanceof Error ? firstReason.reason.message : String(firstReason?.reason ?? err)}`
            )
          }
          // Header merge: identity fields (supplier, invoice #, date, PO) read
          // best from the FIRST page; financial fields (totals, taxes, fees)
          // print on the LAST page of multi-page invoices. mergeResult is
          // first-wins, so feed it page order for identity and reverse page
          // order for the money fields.
          const identityMeta: Partial<OcrResult> = {}
          for (const { result } of pageOcrResults) mergeResult(result, identityMeta)
          const moneyMeta: Partial<OcrResult> = {}
          for (const { result } of [...pageOcrResults].reverse()) mergeResult(result, moneyMeta)
          mergeResult({
            ...(moneyMeta as OcrResult),
            supplierName:  identityMeta.supplierName  ?? null,
            invoiceNumber: identityMeta.invoiceNumber ?? null,
            invoiceDate:   identityMeta.invoiceDate   ?? null,
            poNumber:      identityMeta.poNumber      ?? null,
            documentType:  identityMeta.documentType  ?? null,
            lineItems: [],
          } as OcrResult, sessionMeta)
        } else {
          console.error('[process] Image OCR failed:', err)
          await prisma.invoiceFile.updateMany({
            where: { id: { in: imageFiles.map(f => f.id) } },
            data: { ocrStatus: 'ERROR' },
          })
          throw err  // re-throw so outer catch sets session to ERROR
        }
      }
    }

    if (nonImgFiles.length > 0) {
      // allSettled so one failing file doesn't abort the others
      const results = await Promise.allSettled(
        nonImgFiles.map(async (file) => {
          const buf = await loadBuffer(file)
          const ft  = file.fileType.toLowerCase()
          let result: OcrResult
          if (ft === 'text/csv' || file.fileName.endsWith('.csv')) {
            result = await extractInvoiceFromCsv(buf.toString('utf-8'))
          } else {
            result = await extractInvoiceFromPdf(buf, scanSupplierName, isLearning, savedFormatNotes)
            // Long-PDF fallback read page by page; name any page it lost.
            const lost = unreadPagesNote(result.unreadPages ?? [], nonImgFiles.length > 1 ? file.fileName : 'the PDF')
            if (lost) scanNotes.push(lost)
          }
          await prisma.invoiceFile.update({
            where: { id: file.id },
            data: { ocrStatus: 'COMPLETE', ocrRawJson: JSON.stringify(result) },
          })
          mergeResult(result, sessionMeta)
          allOcrItems = [...allOcrItems, ...result.lineItems]
        })
      )
      for (const [i, r] of results.entries()) {
        if (r.status === 'rejected') {
          console.error(`[process] OCR failed for ${nonImgFiles[i].fileName}:`, r.reason)
          unreadPages.push(pageNumberById.get(nonImgFiles[i].id) ?? i + 1)
          await prisma.invoiceFile.update({ where: { id: nonImgFiles[i].id }, data: { ocrStatus: 'ERROR' } })
        }
      }
    }

    // If nothing was extracted and at least one file errored, this session is
    // an OCR failure — surface ERROR instead of an empty REVIEW screen.
    if (allOcrItems.length === 0) {
      const states = await prisma.invoiceFile.findMany({
        where: { sessionId: params.id },
        select: { ocrStatus: true },
      })
      if (states.some(f => f.ocrStatus === 'ERROR')) {
        throw new Error('Scanning failed for all uploaded files — no line items were extracted. Retry, or re-upload clearer photos.')
      }
    }

    console.log(`[process] Extracted ${allOcrItems.length} items`)

    // ── Resolve the supplier BEFORE matching ────────────────────────────────
    // The in-memory `session` was loaded at the top of this route, BEFORE the
    // quick-peek + OCR discovered the supplier (those write the DB, not this
    // object). Matching with the stale `session.supplierName` — which is null
    // for a photo uploaded without a pre-selected supplier — hides EVERY learned
    // rule and item-code rule for the real supplier: item-code tier-0 is skipped
    // (empty supplier list) and learned rules load only the generic '' bucket,
    // so a line falls through to fuzzy (e.g. "OIL CANOLA W/ ANTIFOAM" fuzzy-hit
    // "Oil Canola" instead of the learned code-7296319 → "Oil Canola Fryer").
    // Prefer the OCR-extracted name; fall back to the session's own or the
    // peek's (falling back to the stale `session` would wipe the peek's name).
    const finalSupplierName = sessionMeta.supplierName ?? scanSupplierName

    // A supplier a PERSON chose is kept: a session already linked to a supplier
    // (picked at upload or fixed on the review screen), or a sorted batch whose
    // supplier name was confirmed on the sorter card. The scan only fills blanks.
    const fromSorter = session.files.some(f => f.peekMeta != null)
    const keepSupplierName = !!session.supplierName && (!!session.supplierId || fromSorter)
    const savedSupplierName = keepSupplierName ? session.supplierName : finalSupplierName

    let autoSupplierId: string | null = null
    if (!session.supplierId && savedSupplierName) {
      // A fuzzy hit links the session as a suggestion only; the spelling is
      // learned when the invoice is approved with it (W6).
      autoSupplierId = (await matchSupplierByName(savedSupplierName))?.supplierId ?? null
    }
    const savedSupplierId = session.supplierId ?? autoSupplierId

    let matched: Awaited<ReturnType<typeof matchLineItems>> = []
    try {
      // Offers are stored under the canonical Supplier.name — pass it so the
      // matcher can find offers even when the OCR name is a variant. Resolve the
      // canonical name from the best-known supplier id (session's own, else the
      // name-matched one) so rules/offers keyed by canonical name are visible.
      const canonicalName = finalSupplierName
        ? await canonicalSupplierName(savedSupplierId, finalSupplierName)
        : null
      matched = await matchLineItems(allOcrItems, finalSupplierName, canonicalName, savedSupplierId)
    } catch (err) {
      // Never land in review with lines missing: a failed match is a failed read.
      console.error('[process] Matching failed:', err)
      throw new ScanFailure(SCAN_FAILED)
    }

    // Sum the split Canadian taxes back into the single InvoiceSession.tax column
    const taxSum = (sessionMeta.gst ?? 0) + (sessionMeta.hst ?? 0) + (sessionMeta.pst ?? 0)
    const taxValue =
      sessionMeta.gst != null || sessionMeta.hst != null || sessionMeta.pst != null
        ? taxSum
        : null

    // Sessions from the confirm-grouping flow (their files carry peekMeta;
    // single-invoice uploads never do) arrive with a HUMAN-CONFIRMED — and
    // possibly hand-corrected — invoice number on the session row. That
    // outranks the full OCR's own read of the same header; OCR only fills
    // the gap when the card had no number.
    const savedInvoiceNumber = fromSorter
      ? session.invoiceNumber ?? sessionMeta.invoiceNumber ?? null
      : sessionMeta.invoiceNumber ?? session.invoiceNumber

    // ── Plain notes for the review screen ───────────────────────────────────
    const lostPhotos = unreadPagesNote(unreadPages)
    if (lostPhotos) scanNotes.unshift(lostPhotos)
    if (sessionMeta.documentType === 'credit_memo') scanNotes.push(CREDIT_MEMO_NOTE)
    // Same supplier + same invoice number already scanned or approved? Say so
    // (never block — a person decides). Best-effort: a failed lookup is no note.
    try {
      const dupNote = await duplicateNoteFor({
        id: params.id,
        parentSessionId: session.parentSessionId,
        supplierId: savedSupplierId,
        supplierName: savedSupplierName,
        invoiceNumber: savedInvoiceNumber,
      })
      if (dupNote) scanNotes.push(dupNote)
    } catch (err) {
      console.warn('[process] Duplicate check failed (non-fatal):', err instanceof Error ? err.message : err)
    }

    // ONE transaction: the old lines out, the new lines in, the session to
    // REVIEW. A failure anywhere leaves the previous state and lands in ERROR
    // below — never a review screen with lines lost or doubled.
    try {
      await prisma.$transaction([
        prisma.invoiceScanItem.deleteMany({ where: { sessionId: params.id } }),
        ...(matched.length > 0 ? [prisma.invoiceScanItem.createMany({
            data: matched.map((item, i) => ({
              sessionId:          params.id,
              rawDescription:     item.description,
              rawQty:             item.qtyShipped ?? item.qtyOrdered ?? null,
              rawUnit:            item.qtyShippedUOM ?? item.qtyOrderedUOM ?? null,
              rawUnitPrice:       item.unitPrice ?? null,
              rawLineTotal:       item.lineTotal ?? null,
              matchedItemId:      item.matchedItemId,
              matchConfidence:    item.matchConfidence,
              matchScore:         item.matchScore,
              action:             item.action,
              previousPrice:      item.previousPrice ?? null,
              newPrice:           item.newPrice ?? null,
              priceDiffPct:       item.priceDiffPct ?? null,
              invoicePackQty:     item.invoicePackQty ?? null,
              invoicePackSize:    item.invoicePackSize ?? null,
              invoicePackUOM:     item.invoicePackUOM ?? null,
              totalQty:           item.totalQty    ?? null,
              totalQtyUOM:        item.totalQtyUOM ?? null,
              ocrConfidence:      item.confidence       ?? null,
              ocrNotes:           item.confidenceNotes  ?? null,
              // Mode-aware fields from the mode-first OCR schema
              pricingMode:        item.pricingMode       ?? null,
              pricingModeSignal:  item.pricingModeSignal ?? null,
              qtyOrdered:         item.qtyOrdered        ?? null,
              qtyOrderedUOM:      item.qtyOrderedUOM     ?? null,
              rate:               item.rate              ?? null,
              rateUOM:            item.rateUOM           ?? null,
              isCatchweight:      item.isCatchweight     ?? false,
              nominalWeight:      item.nominalWeight     ?? null,
              lineCategory:       item.lineCategory      ?? null,
              supplierItemCode:   item.supplierItemCode  ?? null,
              taxFlag:            item.taxFlag           ?? null,
              lineTaxAmount:      item.lineTaxAmount     ?? null,
              bbox:               item.bbox              ?? Prisma.DbNull,
              sortOrder:          i,
            })),
          })] : []),
        prisma.invoiceSession.update({
          where: { id: params.id },
          data: {
            status:          'REVIEW',
            supplierName:    savedSupplierName,
            invoiceDate:     sessionMeta.invoiceDate   ?? session.invoiceDate,
            invoiceNumber:   savedInvoiceNumber,
            poNumber:        sessionMeta.poNumber        ?? null,
            subtotal:        sessionMeta.subtotal        ?? null,
            tax:             taxValue,
            discount:        sessionMeta.discount        ?? null,
            fuelSurcharge:   sessionMeta.fuelSurcharge   ?? null,
            freight:         sessionMeta.freight         ?? null,
            minimumOrderFee: sessionMeta.minimumOrderFee ?? null,
            gst:             sessionMeta.gst             ?? null,
            hst:             sessionMeta.hst             ?? null,
            pst:             sessionMeta.pst             ?? null,
            ...(sessionMeta.otherCharges && sessionMeta.otherCharges.length > 0
              ? { otherCharges: sessionMeta.otherCharges }
              : {}),
            total:           sessionMeta.total ?? null,
            // Unread pages, credit memo, likely duplicate — null when all clear.
            errorMessage:    joinScanNotes(scanNotes),
            ...(autoSupplierId ? { supplierId: autoSupplierId } : {}),
          },
        }),
      ])
    } catch (err) {
      console.error('[process] Saving scan lines failed:', err)
      throw new ScanFailure(SCAN_FAILED)
    }

    // Learning-mode layout notes stay in the files' stored OCR results
    // (ocrRawJson); approve saves them for the supplier once a person has
    // reviewed the invoice and it needed few corrections.

    const updatedFiles = await prisma.invoiceFile.findMany({
      where: { sessionId: params.id },
      select: { ocrStatus: true },
    })
    const ocrErrorCount = updatedFiles.filter(f => f.ocrStatus === 'ERROR').length

    return NextResponse.json({
      processed: matched.length,
      ocrItemCount: allOcrItems.length,
      ocrErrors: ocrErrorCount,
      status: 'REVIEW',
    })

  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (!(err instanceof ScanFailure)) console.error('[process] Unhandled error:', msg)
    // A retry's reused and covered files keep their stored read: put them back
    // to COMPLETE so the next Retry reuses them again instead of re-reading a
    // covered photo on its own (which would double its lines).
    if (retryPlan) {
      const keep = [...retryPlan.reuse, ...retryPlan.covered]
      if (keep.length > 0) {
        await prisma.invoiceFile.updateMany({
          where: { id: { in: keep }, ocrStatus: 'PROCESSING' },
          data: { ocrStatus: 'COMPLETE' },
        }).catch(() => {})
      }
    }
    await prisma.invoiceFile.updateMany({
      where: { sessionId: params.id, ocrStatus: 'PROCESSING' },
      data: { ocrStatus: 'ERROR' },
    }).catch(() => {})
    await prisma.invoiceSession.update({
      where: { id: params.id },
      data: { status: 'ERROR', errorMessage: msg.slice(0, 500) },
    }).catch(() => {})
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}

// ── DELETE /api/invoices/sessions/[id]/process — cancel processing ─────────
export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  try { await requireSession() }
  catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
    throw e
  }
  try {
    await prisma.invoiceFile.updateMany({
      where: { sessionId: params.id, ocrStatus: 'PROCESSING' },
      data: { ocrStatus: 'PENDING' },
    })
    await prisma.invoiceSession.update({
      where: { id: params.id },
      data: { status: 'UPLOADING' },
    })
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    // P2025 = record not found — session already deleted, treat as success
    if (!msg.includes('P2025')) throw err
  }
  return NextResponse.json({ ok: true })
}

// ── Helpers ────────────────────────────────────────────────────────────────

/** Another request claimed this session first (see the claim above). */
class ClaimLost extends Error {}
/** Nothing left to read after the claim — rolled back, answered 400. */
class NothingPending extends Error {}
/** A read/save failure whose message is already plain words for the person. */
class ScanFailure extends Error {}

/**
 * "Looks like a duplicate of invoice 72662036 from Snow Cap (approved Nov 23)."
 * when another invoice — same supplier (id, else name ignoring case), same
 * normalised number, already in review / being approved / approved, not this
 * one or a split copy of it — exists. Null otherwise.
 */
async function duplicateNoteFor(self: {
  id: string
  parentSessionId: string | null
  supplierId: string | null
  supplierName: string | null
  invoiceNumber: string | null
}): Promise<string | null> {
  if (!self.invoiceNumber?.trim()) return null
  const name = self.supplierName?.trim() || null
  const who: Prisma.InvoiceSessionWhereInput[] = [
    ...(self.supplierId ? [{ supplierId: self.supplierId }] : []),
    ...(name ? [{ supplierName: { equals: name, mode: 'insensitive' as const } }] : []),
  ]
  if (who.length === 0) return null
  const candidates = await prisma.invoiceSession.findMany({
    where: { id: { not: self.id }, status: { in: [...DUPLICATE_STATUSES] }, OR: who },
    select: {
      id: true, status: true, invoiceNumber: true, supplierName: true, supplierId: true,
      parentSessionId: true, approvedAt: true, createdAt: true,
    },
    orderBy: { createdAt: 'desc' },
    take: 500,
  })
  const dup = findDuplicate(self, candidates)
  return dup ? duplicateNote(dup, dup.supplierName ?? name) : null
}

function isImage(fileType: string, fileName: string): boolean {
  const ft = fileType.toLowerCase()
  return ft.startsWith('image/') || /\.(jpe?g|png|webp|gif|heic|heif)$/i.test(fileName)
}

function mergeResult(result: OcrResult, meta: Partial<OcrResult>) {
  if (meta.supplierName    == null && result.supplierName    != null) meta.supplierName    = result.supplierName
  if (meta.invoiceDate     == null && result.invoiceDate     != null) meta.invoiceDate     = result.invoiceDate
  if (meta.invoiceNumber   == null && result.invoiceNumber   != null) meta.invoiceNumber   = result.invoiceNumber
  if (meta.poNumber        == null && result.poNumber        != null) meta.poNumber        = result.poNumber
  if (meta.subtotal        == null && result.subtotal        != null) meta.subtotal        = result.subtotal
  if (meta.discount        == null && result.discount        != null) meta.discount        = result.discount
  if (meta.fuelSurcharge   == null && result.fuelSurcharge   != null) meta.fuelSurcharge   = result.fuelSurcharge
  if (meta.freight         == null && result.freight         != null) meta.freight         = result.freight
  if (meta.minimumOrderFee == null && result.minimumOrderFee != null) meta.minimumOrderFee = result.minimumOrderFee
  if (meta.gst             == null && result.gst             != null) meta.gst             = result.gst
  if (meta.hst             == null && result.hst             != null) meta.hst             = result.hst
  if (meta.pst             == null && result.pst             != null) meta.pst             = result.pst
  if (meta.total           == null && result.total           != null) meta.total           = result.total
  if (meta.formatNotes     == null && result.formatNotes     != null) meta.formatNotes     = result.formatNotes
  // Any part read as a credit memo makes the whole document one.
  if (result.documentType === 'credit_memo') meta.documentType = 'credit_memo'
}
