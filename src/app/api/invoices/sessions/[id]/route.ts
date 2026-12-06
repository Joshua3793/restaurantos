import { scanPacksFor } from '@/lib/invoice/check-row'
import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { Prisma } from '@prisma/client'
import { learnAlias } from '@/lib/supplier-matcher'
import { requireSession, AuthError } from '@/lib/auth'
import { PRICING_SELECT } from '@/lib/item-model'
import { listedPrice, withLastCost } from '@/lib/cost-basis'
import { offerListedPrice } from '@/lib/offer-price'
import { offerPricePerBase } from '@/lib/supplier-offers'
import { parseInvoiceDate } from '@/lib/purchase-date'
import { redateSession } from '@/lib/invoice-redate'
import { deleteSession, RollbackRefused } from '@/lib/invoice/rollback-load'
import { checkInvoicePatch } from '@/lib/invoice/patch-rules'
import { assertRcWritable } from '@/lib/rc-scope'
import { parseReviewState, reviewStateShapeError, type ReviewState } from '@/lib/invoice/review-state'
import { clearReviewState, statusChangeClearsReview } from '@/lib/invoice/review-state-clear'
import { LAST_LINE_FIELDS, keptOldPrice, type LastSupplierLine } from '@/lib/invoice/last-supplier-price'
import { isIsoDay } from '@/lib/invoice-date-check'
import { PRICE_JUMP_WHERE } from '@/lib/invoice/price-alert-rules'

/** The reviewer's saved decisions, or null. Read on its own and forgiven: the
 *  column is left out of every default query (src/lib/prisma.ts) and may not
 *  exist yet where the migration hasn't run — the drawer then works from memory. */
async function readReviewState(sessionId: string, lineIds: ReadonlySet<string>): Promise<ReviewState | null> {
  try {
    const row = await prisma.invoiceSession.findUnique({ where: { id: sessionId }, select: { reviewState: true } })
    return row?.reviewState ? parseReviewState(row.reviewState, lineIds) : null
  } catch (e) {
    console.error('[invoice session] reviewState unreadable:', (e as Error).message)
    return null
  }
}

const lastLineSelect = Object.fromEntries(LAST_LINE_FIELDS.map(k => [k, true])) as Record<(typeof LAST_LINE_FIELDS)[number], true>

/**
 * "↑18% vs last Sysco invoice, 12 Nov": for every item on this invoice, the
 * most recent APPROVED line for that item from another invoice of the SAME
 * supplier (never this invoice, its parent or its split copies). One query for
 * the whole invoice. The price fields go back raw; the drawer reads both sides
 * through the same per-base normalisation it already uses.
 */
async function lastSupplierLines(session: {
  id: string; supplierId: string | null; parentSessionId: string | null
  scanItems: Array<{ matchedItemId: string | null }>
}): Promise<Map<string, LastSupplierLine>> {
  const out = new Map<string, LastSupplierLine>()
  if (!session.supplierId) return out
  const itemIds = [...new Set(session.scanItems.map(s => s.matchedItemId).filter((x): x is string => !!x))]
  if (itemIds.length === 0) return out
  const exclude = session.parentSessionId ? [session.id, session.parentSessionId] : [session.id]
  try {
    const rows = await prisma.invoiceScanItem.findMany({
      where: {
        matchedItemId: { in: itemIds },
        action: { in: ['UPDATE_PRICE', 'ADD_SUPPLIER', 'CREATE_NEW'] },
        session: {
          status: 'APPROVED',
          supplierId: session.supplierId,
          id: { notIn: exclude },
          OR: [{ parentSessionId: null }, { parentSessionId: { notIn: exclude } }],
        },
      },
      select: {
        matchedItemId: true,
        rawDescription: true,
        matchedItem: { select: { itemName: true } },
        ...lastLineSelect,
        session: { select: { id: true, invoiceDate: true, purchaseDate: true, errorMessage: true, parent: { select: { errorMessage: true } } } },
      },
      orderBy: [
        { session: { purchaseDate: { sort: 'desc', nulls: 'last' } } },
        { session: { createdAt: 'desc' } },
      ],
      take: 3000,
    })
    const str = (v: unknown) => (v === null || v === undefined ? null : String(v))
    for (const r of rows) {
      if (!r.matchedItemId || out.has(r.matchedItemId)) continue
      if (r.rawUnitPrice == null && r.rate == null) continue
      // "Receive the stock, keep the old price": its printed price was never
      // taken, so it is not the last price — the one before it is.
      // A kitchen copy (split clone) carries no note; its parent's says it.
      const note = r.session.errorMessage ?? r.session.parent?.errorMessage ?? null
      if (keptOldPrice(note, r.matchedItem?.itemName, r.rawDescription)) continue
      const rec = r as unknown as Record<string, unknown>
      const fields = Object.fromEntries(LAST_LINE_FIELDS.map(k => [k, str(rec[k])])) as Omit<LastSupplierLine, 'sessionId' | 'date'>
      out.set(r.matchedItemId, {
        ...fields,
        sessionId: r.session.id,
        date: isIsoDay(r.session.invoiceDate) ? r.session.invoiceDate : r.session.purchaseDate?.toISOString().slice(0, 10) ?? null,
      })
    }
  } catch (e) {
    console.error('[invoice session] last supplier prices failed:', (e as Error).message)
  }
  return out
}

// `deleteSession`'s rollback transaction is given 30s of headroom
// (`TX_OPTIONS` in rollback-load.ts) for a large invoice's serial restores —
// past the Vercel function default, which would kill the request (and the
// transaction with it) before Prisma's own timeout ever fires.
export const maxDuration = 300

type ScanPack = { packQty: number | null; packSize: number | null; packUOM: string | null }

/**
 * The case size the scanner read off THIS paper, per line. A line's own pack can
 * be the one learned from the last approved invoice, so the check screen shows
 * both. Read from the stored scan result; never sent to the client whole.
 */
async function scannedPacks(sessionId: string, lines: Array<{ id: string; rawDescription: string | null }>): Promise<Map<string, ScanPack>> {
  try {
    const files = await prisma.invoiceFile.findMany({
      where: { sessionId, ocrRawJson: { not: null } },
      select: { ocrRawJson: true },
      orderBy: { createdAt: 'asc' },
    })
    const ocrLines: Array<Record<string, unknown>> = []
    for (const f of files) {
      try {
        const parsed = JSON.parse(f.ocrRawJson as string) as { lineItems?: unknown }
        if (Array.isArray(parsed.lineItems)) ocrLines.push(...(parsed.lineItems as Array<Record<string, unknown>>))
      } catch { /* an unreadable scan result just means no reading to show */ }
    }
    return scanPacksFor(lines, ocrLines)
  } catch {
    return new Map()
  }
}

// GET /api/invoices/sessions/[id] — get session with full details
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  try { await requireSession('LEAD') }
  catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
    throw e
  }

  const session = await prisma.invoiceSession.findUnique({
    where: { id: params.id },
    include: {
      // The CANONICAL supplier name. Offers are keyed by it (canonicalSupplierName)
      // while `supplierName` may be an OCR variant, so the review UI needs it to
      // resolve a line through the same offer the approve route will.
      supplier: { select: { name: true } },
      files: { select: { id: true, fileName: true, fileType: true, fileUrl: true, ocrStatus: true, displayRotation: true }, orderBy: { createdAt: 'asc' } },
      scanItems: {
        include: { matchedItem: { select: { id: true, itemName: true, lastUpdated: true, ...PRICING_SELECT, supplierPrices: true } } },
        orderBy: { sortOrder: 'asc' },
      },
      // The approved report's "Price alerts" = real price moves only; a
      // "cheaper elsewhere" note lives on the Price alerts page.
      priceAlerts: {
        where: PRICE_JUMP_WHERE,
        include: { inventoryItem: { select: { id: true, itemName: true } } },
      },
      recipeAlerts: {
        include: { recipe: { select: { id: true, name: true, menuPrice: true } } },
      },
    },
  })

  if (!session) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const [reviewState, lastLines, scanPacks] = await Promise.all([
    session.status === 'REVIEW' ? readReviewState(session.id, new Set(session.scanItems.map(s => s.id))) : Promise.resolve(null),
    session.status === 'REVIEW' ? lastSupplierLines(session) : Promise.resolve(new Map<string, LastSupplierLine>()),
    session.status === 'REVIEW' ? scannedPacks(session.id, session.scanItems) : Promise.resolve(new Map<string, ScanPack>()),
  ])
  // Re-populate the computed pricePerBaseUnit on each matchedItem and on every
  // supplierPrices entry so the invoice review UI survives the stored-column drop.
  // offerPricePerBase derives from the offer's own packChain+pricing, priced
  // against the matched item's base unit + bridges (its select spreads PRICING_SELECT).
  const scanItems = session.scanItems.map(si0 => {
    const scanPack = scanPacks.get(si0.id)
    const si = scanPack ? { ...si0, scanPack } : si0
    const mi = si.matchedItem
    if (!mi) return si
    const lastSupplierLine = lastLines.get(mi.id) ?? null
    const supplierPrices = mi.supplierPrices.map(o => ({
      ...o,
      pricePerBaseUnit: offerPricePerBase(o, mi),
      lastPrice: offerListedPrice(o), // computed from pricing, not the column
    }))
    return { ...si, lastSupplierLine, matchedItem: { ...withLastCost(mi), purchasePrice: listedPrice(mi), supplierPrices } }
  })
  return NextResponse.json({ ...session, scanItems, reviewState })
}

// PATCH /api/invoices/sessions/[id] — update session header fields or scan item actions
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  // Reviewing an invoice is a Lead's job and up (the page itself is LEAD+);
  // what each role may change, and when, is decided by checkInvoicePatch.
  let user
  try { user = await requireSession('LEAD') }
  catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
    throw e
  }

  const body = await req.json()

  const current = await prisma.invoiceSession.findUnique({
    where: { id: params.id },
    select: { id: true, status: true },
  })
  if (!current) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  // Persist a file's display rotation (user straightening a sideways scan).
  // Display only — allowed in any state, but only on this invoice's own pages.
  if (body.fileId && body.displayRotation !== undefined) {
    const deg = ((((Number(body.displayRotation) || 0) % 360) + 360) % 360)
    const { count } = await prisma.invoiceFile.updateMany({
      where: { id: body.fileId, sessionId: params.id },
      data: { displayRotation: deg },
    })
    if (count === 0) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    return NextResponse.json({ id: body.fileId, displayRotation: deg })
  }

  const refusal = checkInvoicePatch(current.status, user.role, body)
  if (refusal) return NextResponse.json({ error: refusal.error }, { status: refusal.status })

  // The reviewer's decisions (review-state.ts). Saved on their own, straight
  // away, and never fatal: where the column doesn't exist yet the drawer is told
  // (503 REVIEW_STATE_UNAVAILABLE) and carries on from memory.
  if (body.reviewState !== undefined) {
    const shapeError = reviewStateShapeError(body.reviewState)
    if (shapeError) return NextResponse.json({ error: shapeError }, { status: 400 })
    const lines = await prisma.invoiceScanItem.findMany({ where: { sessionId: params.id }, select: { id: true } })
    const state = body.reviewState === null ? null : parseReviewState(body.reviewState, new Set(lines.map(l => l.id)))
    try {
      const { count } = await prisma.invoiceSession.updateMany({
        where: { id: params.id, status: 'REVIEW' },
        data: { reviewState: state === null ? Prisma.DbNull : (state as unknown as Prisma.InputJsonValue) },
      })
      if (count === 0) return NextResponse.json({ error: 'This invoice is no longer in review.' }, { status: 409 })
    } catch (e) {
      console.error('[invoice session] reviewState not saved:', (e as Error).message)
      return NextResponse.json({ error: 'Review progress can’t be saved yet.', code: 'REVIEW_STATE_UNAVAILABLE' }, { status: 503 })
    }
    return NextResponse.json({ reviewState: state })
  }

  if (body.revenueCenterId) {
    try { await assertRcWritable(user, body.revenueCenterId) }
    catch (e) {
      if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
      throw e
    }
  }

  // Update scan item action/match
  if (body.scanItemId) {
    // The line must belong to THIS invoice — the id alone is not enough — and the
    // invoice must STILL be in review at the moment of the write: an approve that
    // claimed it since the check above has already read its lines.
    const { count } = await prisma.invoiceScanItem.updateMany({
      where: { id: body.scanItemId, sessionId: params.id, session: { status: 'REVIEW' } },
      data: {
        action:             body.action,
        matchedItemId:      body.matchedItemId,
        rawQty:             body.rawQty !== undefined ? body.rawQty : undefined,
        rawUnit:            body.rawUnit !== undefined ? body.rawUnit : undefined,
        rawUnitPrice:       body.rawUnitPrice !== undefined ? body.rawUnitPrice : undefined,
        rawLineTotal:       body.rawLineTotal !== undefined ? body.rawLineTotal : undefined,
        newPrice:           body.newPrice !== undefined ? body.newPrice : undefined,
        previousPrice:      body.previousPrice !== undefined ? body.previousPrice : undefined,
        priceDiffPct:       body.priceDiffPct !== undefined ? body.priceDiffPct : undefined,
        approved:           body.approved !== undefined ? body.approved : undefined,
        isNewItem:          body.isNewItem !== undefined ? body.isNewItem : undefined,
        // Accept either an object (AddNewItemModal) or an already-stringified
        // JSON payload (drawer line edits stage the stored string shape) —
        // never double-encode.
        newItemData:        body.newItemData !== undefined
          ? (typeof body.newItemData === 'string' ? body.newItemData : JSON.stringify(body.newItemData))
          : undefined,
        invoicePackQty:     body.invoicePackQty !== undefined ? body.invoicePackQty : undefined,
        invoicePackSize:    body.invoicePackSize !== undefined ? body.invoicePackSize : undefined,
        invoicePackUOM:     body.invoicePackUOM !== undefined ? body.invoicePackUOM : undefined,
        totalQty:           body.totalQty !== undefined ? body.totalQty : undefined,
        totalQtyUOM:        body.totalQtyUOM !== undefined ? body.totalQtyUOM : undefined,
        revenueCenterId:    body.revenueCenterId !== undefined ? body.revenueCenterId : undefined,
        // Per-RC split: array [{rcId, qty}] in count UOM, or null to clear.
        rcSplit:            body.rcSplit !== undefined ? body.rcSplit : undefined,
        // Mode-aware fields (editable from v2 drawer)
        pricingMode:        body.pricingMode       !== undefined ? body.pricingMode       : undefined,
        pricingModeSignal:  body.pricingModeSignal !== undefined ? body.pricingModeSignal : undefined,
        qtyOrdered:         body.qtyOrdered        !== undefined ? body.qtyOrdered        : undefined,
        qtyOrderedUOM:      body.qtyOrderedUOM     !== undefined ? body.qtyOrderedUOM     : undefined,
        rate:               body.rate              !== undefined ? body.rate              : undefined,
        rateUOM:            body.rateUOM           !== undefined ? body.rateUOM           : undefined,
        isCatchweight:      body.isCatchweight     !== undefined ? body.isCatchweight     : undefined,
        nominalWeight:      body.nominalWeight     !== undefined ? body.nominalWeight     : undefined,
        lineCategory:       body.lineCategory      !== undefined ? body.lineCategory      : undefined,
        supplierItemCode:   body.supplierItemCode  !== undefined ? body.supplierItemCode  : undefined,
        matchConfidence:    body.matchConfidence   !== undefined ? body.matchConfidence   : undefined,
        matchScore:         body.matchScore        !== undefined ? body.matchScore        : undefined,
      },
    })
    if (count === 0) {
      const onThis = await prisma.invoiceScanItem.findFirst({ where: { id: body.scanItemId, sessionId: params.id }, select: { id: true } })
      return onThis
        ? NextResponse.json({ error: 'This invoice is no longer in review — reopen it to change a line.' }, { status: 409 })
        : NextResponse.json({ error: 'Line not found on this invoice' }, { status: 404 })
    }
    const item = await prisma.invoiceScanItem.findUnique({ where: { id: body.scanItemId } })
    return NextResponse.json(item)
  }

  // Update supplier assignment — also learns the alias
  if (body.supplierId !== undefined && !body.scanItemId) {
    const session = await prisma.invoiceSession.findUnique({
      where: { id: params.id },
      select: { supplierName: true },
    })
    if (!session) return NextResponse.json({ error: 'Not found' }, { status: 404 })

    const { count } = await prisma.invoiceSession.updateMany({
      where: { id: params.id, status: 'REVIEW' },
      data: { supplierId: body.supplierId },
    })
    if (count === 0) return NextResponse.json({ error: 'This invoice is no longer in review.' }, { status: 409 })
    const updated = await prisma.invoiceSession.findUnique({ where: { id: params.id } })

    // Learn alias: associate this OCR name with the chosen supplier
    if (body.supplierId && session.supplierName) {
      // Re-point the alias so this OCR name authoritatively maps to the chosen
      // supplier. Remove it from any OTHER supplier first: a prior wrong fuzzy
      // auto-link (matchSupplierByName learns fuzzy hits ≥50% as aliases) would
      // otherwise keep resolving future invoices to the wrong record even after
      // the user corrects this one. The manual choice is authoritative.
      await prisma.supplierAlias.deleteMany({
        where: {
          name:       { equals: session.supplierName, mode: 'insensitive' },
          supplierId: { not: body.supplierId },
        },
      })
      await learnAlias(body.supplierId, session.supplierName)
    } else if (body.supplierId === null && session.supplierName) {
      // Clearing the link: the user is saying this OCR name should NOT map to the
      // auto-picked supplier. Drop the learned alias entirely so it stops
      // auto-linking future invoices to the wrong supplier.
      await prisma.supplierAlias.deleteMany({
        where: { name: { equals: session.supplierName, mode: 'insensitive' } },
      })
    }

    return NextResponse.json(updated)
  }

  // The reviewer can correct a misread invoice number / date (e.g. 02/09 read as
  // 9 Feb instead of 2 Sep). The date must stay the OCR's "YYYY-MM-DD" shape —
  // purchaseDate, count-expected and every spend window parse it that way.
  if (body.invoiceDate !== undefined && body.invoiceDate !== null) {
    const s = String(body.invoiceDate).trim()
    // Round-trip check: JS rolls "2026-02-30" over to 2 Mar instead of failing.
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || parseInvoiceDate(s)?.toISOString().slice(0, 10) !== s) {
      return NextResponse.json({ error: 'Invoice date must be a real date (YYYY-MM-DD)' }, { status: 400 })
    }
    body.invoiceDate = s
  }
  if (body.invoiceNumber !== undefined && body.invoiceNumber !== null) {
    body.invoiceNumber = String(body.invoiceNumber).trim() || null
  }

  // Correcting the invoice date must also re-resolve `purchaseDate`.
  //
  // `purchaseDate` is the canonical received date — every spend, COGS, supplier and
  // theoretical-stock reader windows on it — but it was only ever computed at
  // approval time. Fixing a misread OCR date here therefore updated the string the
  // UI shows while leaving the column every report actually reads pointing at the
  // wrong day. (Live data has an invoice OCR'd as 6 Oct, two months in the future.)
  //
  // Only for a session that already HAS a resolved date: an unapproved one gets its
  // purchaseDate from the approve route, and writing one early would mark it as
  // received before anyone approved it.
  //
  // Split clones (child sessions made at approve for other revenue centers) carry
  // their own copy of both dates and their lines are what COGS counts, so the
  // correction goes through redateSession, which moves parent + clones together.
  if (body.invoiceDate !== undefined) {
    await redateSession(prisma, params.id, body.invoiceDate)
  }

  // Printed header money (the "does it add up" strip edits each figure in place).
  // A blank clears it; anything else must be a real number. Other charges are a
  // list of { label, amount }.
  const MONEY_FIELDS = ['subtotal', 'tax', 'gst', 'pst', 'hst', 'fuelSurcharge', 'freight', 'discount', 'minimumOrderFee', 'total'] as const
  for (const k of MONEY_FIELDS) {
    const v = body[k]
    if (v === undefined) continue
    if (v === null || v === '') { body[k] = null; continue }
    const n = Number(v)
    if (!Number.isFinite(n)) return NextResponse.json({ error: 'Amounts must be numbers' }, { status: 400 })
    body[k] = Math.round(n * 100) / 100
  }
  if (body.otherCharges !== undefined && body.otherCharges !== null) {
    if (!Array.isArray(body.otherCharges)) return NextResponse.json({ error: 'Other charges must be a list' }, { status: 400 })
    const list: Array<{ label: string; amount: number }> = []
    for (const c of body.otherCharges as Array<{ label?: unknown; amount?: unknown }>) {
      const n = Number(c?.amount)
      if (!Number.isFinite(n)) return NextResponse.json({ error: 'Amounts must be numbers' }, { status: 400 })
      list.push({ label: String(c?.label ?? '').trim() || 'Other charge', amount: Math.round(n * 100) / 100 })
    }
    body.otherCharges = list
  }

  // Update session header — only while the status is still the one the rules
  // were checked against (an approve may have claimed it in between).
  const { count: headerCount } = await prisma.invoiceSession.updateMany({
    where: { id: params.id, status: current.status },
    data: {
      supplierName:    body.supplierName,
      invoiceNumber:   body.invoiceNumber,
      subtotal:        body.subtotal !== undefined ? body.subtotal : undefined,
      tax:             body.tax !== undefined ? body.tax : undefined,
      total:           body.total !== undefined ? body.total : undefined,
      gst:             body.gst !== undefined ? body.gst : undefined,
      pst:             body.pst !== undefined ? body.pst : undefined,
      hst:             body.hst !== undefined ? body.hst : undefined,
      fuelSurcharge:   body.fuelSurcharge !== undefined ? body.fuelSurcharge : undefined,
      freight:         body.freight !== undefined ? body.freight : undefined,
      discount:        body.discount !== undefined ? body.discount : undefined,
      minimumOrderFee: body.minimumOrderFee !== undefined ? body.minimumOrderFee : undefined,
      otherCharges:    body.otherCharges !== undefined ? (body.otherCharges ?? Prisma.DbNull) : undefined,
      status:          body.status,
      revenueCenterId: body.revenueCenterId !== undefined ? body.revenueCenterId : undefined,
    },
  })
  if (headerCount === 0) return NextResponse.json({ error: 'This invoice changed while you were editing — reopen it and try again.' }, { status: 409 })
  // Rejected, or back in review ("Review again" / un-reject): the decisions
  // saved during the last review no longer apply. Its own guarded statement —
  // a missing column must never fail the status change itself.
  if (statusChangeClearsReview(current.status, body.status)) await clearReviewState(prisma, params.id)
  const session = await prisma.invoiceSession.findUnique({ where: { id: params.id } })
  return NextResponse.json(session)
}

// DELETE /api/invoices/sessions/[id]
// Deletes the session and rolls back what its approval wrote — supplier offers,
// item prices, learned supplier wordings and items it created — in ONE transaction, from
// the undo records the approve route left behind. A row someone has edited since
// the approval is never overwritten; it comes back in `skipped` saying why.
// Sessions approved before those records existed fall back to today's
// best-effort price revert (`legacy: true`).
//
// The load, the gate, the plan and the transaction all live in
// `deleteSession` — shared verbatim with the bulk DELETE and the `delete-plan`
// preview, so what the preview promises is what this does.
export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  let user
  try { user = await requireSession() }
  catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
    throw e
  }

  // ?ifUnstarted=1 — the phone clearing a session IT created that never got a
  // page (useNativeScan). One guarded statement, so it can never take an
  // invoice that has pages, lines, a sort or a copy, whatever happened since
  // the phone last looked: anything else is refused (409) and left alone.
  if (new URL(req.url).searchParams.get('ifUnstarted') === '1') {
    const { count } = await prisma.invoiceSession.deleteMany({
      where: {
        id: params.id, status: 'UPLOADING', parentSessionId: null,
        files: { none: {} }, scanItems: { none: {} }, clones: { none: {} },
      },
    })
    if (count > 0) return NextResponse.json({ deleted: true })
    const exists = await prisma.invoiceSession.findUnique({ where: { id: params.id }, select: { id: true } })
    return exists
      ? NextResponse.json({ error: 'The invoice has started — left as it is' }, { status: 409 })
      : NextResponse.json({ error: 'Not found' }, { status: 404 })
  }

  try {
    return NextResponse.json(await deleteSession(params.id, user))
  } catch (e) {
    if (e instanceof RollbackRefused) return NextResponse.json({ error: e.message }, { status: e.status })
    throw e
  }
}
