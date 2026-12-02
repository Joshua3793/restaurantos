import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { buildConsumptionMap, buildPurchaseMap, buildWastageMap, buildPrepMap, buildCountFinalizedMap, buildTransferMap } from '@/lib/count-expected'
import { MovementLedger } from '@/lib/ledger-balance'
import { resolveCountUom, countDimsOf } from '@/lib/count-uom'
import { lastCost, withLastCost } from '@/lib/cost-basis'
import { requireSession, AuthError } from '@/lib/auth'
import { resolveScopedRcIds, scopeWhereFromParams, assertRcWritable } from '@/lib/rc-scope'
import { seesCountMoney, redactSessionMoney } from '@/lib/count-redact'
import { sortByShelf } from '@/lib/count-shelf-order'
import { sessionItemWhere, defaultPlanSlot } from '@/lib/count/session-items'

// Mutating handlers must never be statically prerendered — a prerendered
// route serves GET only and returns 405 for everything else.
export const dynamic = 'force-dynamic'

// ── GET /api/count/sessions ───────────────────────────────────────────────────
export async function GET(req: NextRequest) {
  let user
  try { user = await requireSession() }
  catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
    throw e
  }

  const { searchParams } = new URL(req.url)

  const scopeWhere = await scopeWhereFromParams(user, searchParams, { nullable: true })

  const sessions = await prisma.countSession.findMany({
    where: {
      AND: [
        // QUICK sessions back single-item quick-counts — keep them out of the
        // count-history list (snapshot/variance reports read them directly).
        { type: { not: 'QUICK' } },
        scopeWhere,
      ],
    },
    orderBy: { startedAt: 'desc' },
    include: { lines: { select: { countedQty: true, skipped: true, carriedForward: true } } },
  })

  const money = seesCountMoney(user.role)
  return NextResponse.json(
    sessions.map(s => {
      const total   = s.lines.length
      // `counted` INCLUDES "Same as last" confirmations; `carried` says how many of
      // them were, so the UI can flag it. `uncounted` is what was left blank —
      // those lines never enter totalCountedValue.
      const counted = s.lines.filter(l => l.countedQty !== null && !l.skipped).length
      const carried = s.lines.filter(l => l.countedQty !== null && !l.skipped && l.carriedForward).length
      const skipped = s.lines.filter(l => l.skipped).length
      const { lines, ...rest } = s
      const row = { ...rest, counts: { total, counted, carried, skipped, uncounted: total - counted - skipped } }
      // Below MANAGER: no totalCountedValue.
      return money ? row : redactSessionMoney(row)
    }),
    // The count page polls this list every 3s and refetches right after every
    // session mutation (create/finalize/delete/edit). A cached/SWR response replays
    // the stale pre-mutation snapshot for up to 10s — so never cache it.
    { headers: { 'Cache-Control': 'no-store' } }
  )
}

// ── POST /api/count/sessions ──────────────────────────────────────────────────
export async function POST(req: NextRequest) {
  let user
  try { user = await requireSession() }
  catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
    throw e
  }

  const {
    label, type = 'FULL', areaFilter, countedBy, sessionDate, revenueCenterId, itemIds: pickedIds, planSlot,
  } = await req.json()

  // An RC-scoped count must target an RC the user may write. An unscoped count
  // (no revenueCenterId — legacy "all items") is left to ADMIN/unscoped callers:
  // resolveScopedRcIds returns null for them, so a scoped user gets no broad reads.
  if (revenueCenterId) {
    try { await assertRcWritable(user, revenueCenterId) }
    catch (e) {
      if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
      throw e
    }
  } else {
    // A scoped user (resolveScopedRcIds !== null) may not create the legacy
    // all-items count — they must target one of their revenue centers.
    const allowed = await resolveScopedRcIds(user)
    if (allowed !== null) {
      return NextResponse.json({ error: 'A revenue center must be selected.' }, { status: 403 })
    }
  }

  const areaIds: string[] = areaFilter
    ? areaFilter.split(',').map((s: string) => s.trim()).filter(Boolean)
    : []

  const unsorted = await prisma.inventoryItem.findMany({
    // RC-scoped count → only items that are members of this revenue center
    // (ItemRevenueCenter). An unscoped count (no rcId) keeps the legacy "all items".
    // `itemIds` (Hot list, catch-up) narrows further — it never widens past these rules.
    where: sessionItemWhere({ areaIds, revenueCenterId, itemIds: pickedIds }),
    include: { storageArea: { select: { name: true } } },
    orderBy: [{ category: 'asc' }, { itemName: 'asc' }],
  })
  // Lines follow the shelf walk: area → shelfOrder (unplaced last) → name.
  const items = sortByShelf(unsorted, i => ({ areaName: i.storageArea?.name, shelfOrder: i.shelfOrder, name: i.itemName }))

  const itemIds = items.map(i => i.id)

  // Earliest "last count date" across all items — defines the lookback window
  const earliestLastCount = items
    .map(i => i.lastCountDate)
    .filter(Boolean)
    .sort((a, b) => ((a as Date) > (b as Date) ? 1 : -1))[0] as Date | undefined

  // Per-item cutoff so each item's expected qty is measured from its OWN last
  // count, not the batch's earliest (which double-counts movements already in a
  // recently-counted item's baseline).
  const cutoff = new Map<string, Date>()
  for (const i of items) if (i.lastCountDate) cutoff.set(i.id, i.lastCountDate)

  // ── Maps: consumption, purchases, wastage, prep, transfers ─────────────────
  // finalizedAt orders same-day prep AND transfers against the count moment.
  const finalizedAt = earliestLastCount ? await buildCountFinalizedMap(itemIds) : new Map<string, Date>()

  // End of the count's own day — a back-dated count must not absorb movements
  // that happened after the date it claims to describe.
  const sessionDay = sessionDate ? new Date(sessionDate) : new Date()
  const until = new Date(sessionDay.getTime() + 24 * 60 * 60 * 1000)
  // Every movement lands in one ledger; the balance runs them in order with the
  // shelf floored at zero after each (src/lib/ledger-balance.ts).
  const ledger = new MovementLedger()
  if (earliestLastCount) {
    await Promise.all([
      buildConsumptionMap(earliestLastCount, revenueCenterId, cutoff, until, ledger),
      buildPurchaseMap(earliestLastCount, revenueCenterId, cutoff, until, ledger),
      buildWastageMap(earliestLastCount, itemIds, revenueCenterId, cutoff, until, ledger),
      buildPrepMap(earliestLastCount, revenueCenterId, cutoff, finalizedAt, until, ledger),
      buildTransferMap(earliestLastCount, revenueCenterId, cutoff, finalizedAt, until, ledger),
    ])
  }

  // ── RC stock baseline ──────────────────────────────────────────────────────
  // For the default RC: baseline is global stockOnHand.
  // For a non-default RC: baseline is StockAllocation.quantity, falling back to
  // 0 (NOT global stockOnHand) when this RC has never been counted — otherwise
  // the first RC count would inflate the baseline by the entire warehouse total.
  const stockAllocationMap = new Map<string, number>()
  let isDefaultRc = false
  if (revenueCenterId && itemIds.length > 0) {
    const rc = await prisma.revenueCenter.findUnique({
      where: { id: revenueCenterId },
      select: { isDefault: true },
    })
    isDefaultRc = !!rc?.isDefault
    const allocations = await prisma.stockAllocation.findMany({
      where: { revenueCenterId, inventoryItemId: { in: itemIds } },
      select: { inventoryItemId: true, quantity: true },
    })
    for (const a of allocations) {
      stockAllocationMap.set(a.inventoryItemId, Number(a.quantity))
    }
  }

  const session = await prisma.countSession.create({
    data: {
      label:       label?.trim() || (type === 'FULL' ? 'Full count' : 'Partial count'),
      sessionDate: sessionDate ? new Date(sessionDate) : new Date(),
      type,
      areaFilter:      areaFilter || null,
      revenueCenterId: revenueCenterId || null,
      planSlot:        defaultPlanSlot({ planSlot, type, sessionDate }),
      countedBy,
      lines: {
        create: items.map((item, i) => {
          const baseStock = revenueCenterId
            ? (stockAllocationMap.has(item.id)
                ? stockAllocationMap.get(item.id)!
                : (isDefaultRc ? Number(item.stockOnHand) : 0))
            : Number(item.stockOnHand)

          const { expected } = ledger.balance(item.id, baseStock)

          // Zero-velocity: a previously-counted item that NO movement touched in
          // its window (transfers included — one would move `expected` off the
          // baseline). expected == baseStock == its last counted qty by construction,
          // so "Same as last" can record it with an honest zero variance.
          const noMovement = item.lastCountDate != null && !ledger.moved(item.id)

          return {
            inventoryItemId: item.id,
            expectedQty:     expected,
            noMovement,
            // Derive from the purchase format (self-heals legacy items whose
            // stored countUOM no longer matches their structure).
            selectedUom:     resolveCountUom(countDimsOf(item)) || item.baseUnit,
            priceAtCount:    lastCost(item),
            sortOrder:       i,
          }
        }),
      },
    },
    include: {
      lines: {
        include: { inventoryItem: { include: { storageArea: true } } },
        orderBy: { sortOrder: 'asc' },
      },
    },
  })

  // Enrich lines with per-RC parLevel from StockAllocation for display
  const parMap2 = new Map<string, number>()
  if (revenueCenterId) {
    const allocs = await prisma.stockAllocation.findMany({
      where: { revenueCenterId, inventoryItemId: { in: itemIds } },
      select: { inventoryItemId: true, parLevel: true },
    })
    for (const a of allocs) {
      if (a.parLevel != null) parMap2.set(a.inventoryItemId, Number(a.parLevel))
    }
  }
  const enrichedLines = session.lines.map(l => ({
    ...l,
    // withPpb re-populates the computed pricePerBaseUnit the count page reads.
    inventoryItem: { ...withLastCost(l.inventoryItem), parLevel: parMap2.get(l.inventoryItemId) ?? null },
  }))

  const created = { ...session, lines: enrichedLines, counts: { total: session.lines.length, counted: 0, carried: 0, skipped: 0, uncounted: session.lines.length } }
  return NextResponse.json(seesCountMoney(user.role) ? created : redactSessionMoney(created), { status: 201 })
}
