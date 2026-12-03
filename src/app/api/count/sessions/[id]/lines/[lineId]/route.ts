import { NextRequest, NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { convertCountQtyToBase, countEntriesToBase, countDimsOf, assertCountableUom, CountUomError, type CountEntry } from '@/lib/count-uom'
import { withLastCost } from '@/lib/cost-basis'
import { requireSession, AuthError } from '@/lib/auth'
import { assertRcWritable } from '@/lib/rc-scope'
import { seesCountMoney, redactLineMoney, seesPreviousCount, redactBlindLine } from '@/lib/count-redact'

// Mutating handlers must never be statically prerendered — a prerendered
// route serves GET only and returns 405 for everything else.
export const dynamic = 'force-dynamic'

// PATCH /api/count/sessions/:id/lines/:lineId
export async function PATCH(
  req: NextRequest,
  { params }: { params: { id: string; lineId: string } }
) {
  // Authenticate BEFORE touching the body. Counting is a STAFF task — no minRole.
  let user
  try { user = await requireSession() }
  catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
    throw e
  }
  const money = seesCountMoney(user.role)
  const previous = seesPreviousCount(user.role)
  const shape = <T extends object>(l: T) => {
    const priced = money ? l : redactLineMoney(l)
    return previous ? priced : redactBlindLine(priced)
  }

  const line = await prisma.countLine.findUnique({
    where: { id: params.lineId },
    include: { inventoryItem: true, session: { select: { revenueCenterId: true, status: true } } },
  })
  // The line must belong to the session in the URL — otherwise the scope check
  // below would be run against one session while writing a line of another.
  if (!line || line.sessionId !== params.id) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  // RC scope: same write guard as PATCH /api/count/sessions/:id — a legacy
  // unscoped session (no RC) is left unguarded.
  if (line.session.revenueCenterId) {
    try { await assertRcWritable(user, line.session.revenueCenterId) }
    catch (e) {
      if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
      throw e
    }
  }

  const body = await req.json()
  const { countedQty, selectedUom, skipped, notes, expectedUpdatedAt, entries, carriedForward, recount } = body

  // "Same as last" copies the expected number without counting — leads and up only
  // (Joshua, 2026-12-02). Cooks count every line.
  if (carriedForward === true && !previous) {
    return NextResponse.json({ error: 'Only a lead or manager can use Same as last.' }, { status: 403 })
  }

  // Optimistic concurrency check: client sends the line's updatedAt it last saw.
  // If the stored updatedAt differs, another device has edited this line.
  if (expectedUpdatedAt && new Date(expectedUpdatedAt).getTime() !== line.updatedAt.getTime()) {
    const { session: _session, ...currentLine } = line
    return NextResponse.json(
      {
        error: 'Conflict',
        message: 'This line was edited on another device. Refresh to see the latest count.',
        currentLine: shape(currentLine),
      },
      { status: 409 },
    )
  }

  const item = line.inventoryItem
  const itemDims = countDimsOf(item)

  // Refuse a unit this item cannot be counted in, rather than converting through a
  // guess. Every unit that reaches a stored quantity is validated here: the body's
  // selectedUom, each mixed-unit entry's unit, and — because a line's unit can go
  // stale while the session is open, if the item's pack format is edited underneath
  // it — the unit already on the line whenever it is used to convert.
  try {
    if (selectedUom !== undefined) assertCountableUom(String(selectedUom), itemDims)
    if (Array.isArray(entries)) {
      for (const e of entries as { unit?: unknown }[]) {
        if (e?.unit) assertCountableUom(String(e.unit), itemDims)
      }
    }
    if (countedQty !== undefined && selectedUom === undefined) {
      assertCountableUom(line.selectedUom, itemDims)
    }
  } catch (e) {
    if (e instanceof CountUomError) {
      return NextResponse.json(
        { error: 'Invalid count unit', message: e.message, itemName: item.itemName },
        { status: 400 },
      )
    }
    throw e
  }

  let data: Parameters<typeof prisma.countLine.update>[0]['data'] = {}

  // entries (mixed-unit) is authoritative when present and non-empty.
  const validEntries: CountEntry[] | null =
    Array.isArray(entries) && entries.length > 0
      ? entries
          .map((e: { unit?: unknown; qty?: unknown }) => ({ unit: String(e.unit ?? ''), qty: Number(e.qty) || 0 }))
          .filter((e: CountEntry) => e.unit)
      : null

  if (skipped === true) {
    // expectedQty is already in baseUnit, so it doubles as the frozen base.
    data = {
      skipped: true, countedQty: line.expectedQty, countedQtyBase: line.expectedQty,
      variancePct: 0, varianceCost: 0, entries: Prisma.DbNull,
    }
  } else if (skipped === false) {
    // Reset to uncounted. selectedUom rides along when the reset was triggered by a
    // unit change on a counted line — the stored qty is meaningless in the new unit,
    // so the count is dropped and the unit kept for re-entry.
    data = {
      skipped: false, countedQty: null, countedQtyBase: null, variancePct: null, varianceCost: null,
      carriedForward: false, entries: Prisma.DbNull,
      ...(selectedUom !== undefined ? { selectedUom } : {}),
    }
  } else if (validEntries && validEntries.length > 0) {
    // Mixed-unit count: entries are authoritative. We store the summed base as
    // countedQty with selectedUom = baseUnit so every legacy reader that does
    // convertCountQtyToBase(countedQty, selectedUom) (a base→base identity)
    // still yields the correct base, while entries remain the source of truth.
    const countedBase = countEntriesToBase(validEntries, itemDims)
    const expected    = Number(line.expectedQty)
    const price       = Number(line.priceAtCount)
    data = {
      entries:      validEntries as unknown as Prisma.InputJsonValue,
      countedQty:   countedBase,
      countedQtyBase: countedBase,
      selectedUom:  item.baseUnit,
      skipped:      false,
      carriedForward: false,
      variancePct:  expected > 0 ? ((countedBase - expected) / expected) * 100 : 0,
      varianceCost: (countedBase - expected) * price,
      ...(notes !== undefined ? { notes } : {}),
    }
  } else if (countedQty !== undefined) {
    const counted   = parseFloat(String(countedQty))
    // selectedUom from body takes priority; fall back to what's already on the line
    const uom       = selectedUom ?? line.selectedUom
    // Convert entered qty to baseUnit for variance comparison (expectedQty is in baseUnit)
    const countedBase = convertCountQtyToBase(counted, uom, itemDims)
    const expected  = Number(line.expectedQty)
    const price     = Number(line.priceAtCount)
    data = {
      countedQty:   counted,
      countedQtyBase: countedBase,
      skipped:      false,
      carriedForward: carriedForward === true,
      entries:      Prisma.DbNull,  // single-unit path clears any prior mixed-unit entries
      // A carried-forward "Same as last" count is unchanged by definition — pin
      // variance to exactly 0 rather than letting base-unit round-trip rounding
      // introduce a tiny non-zero figure.
      variancePct:  carriedForward === true ? 0 : (expected > 0 ? ((countedBase - expected) / expected) * 100 : 0),
      varianceCost: carriedForward === true ? 0 : (countedBase - expected) * price,
      ...(selectedUom !== undefined ? { selectedUom } : {}),
      ...(notes       !== undefined ? { notes }       : {}),
    }
  } else {
    if (selectedUom !== undefined) {
      data.selectedUom = selectedUom
      // A bare unit change on a line that already carries a count re-states what the
      // stored qty MEANS, so the frozen base (and the variance derived from it) must
      // follow. The count UI resets to uncounted instead (skipped: false above), but
      // the API must not be able to leave countedQtyBase inconsistent with qty/uom.
      if (!line.skipped && line.countedQty != null && !Array.isArray(line.entries)) {
        const countedBase = convertCountQtyToBase(Number(line.countedQty), String(selectedUom), itemDims)
        const expected    = Number(line.expectedQty)
        const price       = Number(line.priceAtCount)
        data.countedQtyBase = countedBase
        data.variancePct    = expected > 0 ? ((countedBase - expected) / expected) * 100 : 0
        data.varianceCost   = (countedBase - expected) * price
      }
    }
    if (notes !== undefined) data.notes = notes
  }

  // A recount keeps the first number once, then saves the new one as the count.
  const isRecount = recount === true && line.recount === 'ASKED' && (data.countedQty !== undefined || data.entries !== undefined)
  if (isRecount) {
    data = {
      ...data,
      recount: 'DONE',
      firstCountedQtyBase: line.countedQtyBase ?? null,
      firstCountedUom: line.selectedUom,
    }
  }

  const updated = await prisma.countLine.update({
    where: { id: params.lineId },
    data,
    include: { inventoryItem: { include: { storageArea: true } } },
  })

  // Re-populate the computed pricePerBaseUnit the count page reads off the line.
  const out = { ...updated, inventoryItem: withLastCost(updated.inventoryItem) }
  // Below MANAGER: no price or $ variance on the line or its item.
  // STAFF counts blind: an open count's line comes back without expected / last numbers.
  return NextResponse.json(line.session.status === 'FINALIZED' ? (money ? out : redactLineMoney(out)) : shape(out))
}
