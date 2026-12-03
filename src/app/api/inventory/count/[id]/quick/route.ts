import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { atLeast } from '@/lib/roles'
import { assertRcWritable } from '@/lib/rc-scope'
import { computeExpectedForItem } from '@/lib/count-expected'
import { recordQuickCount } from '@/lib/quick-count'
import { convertBaseToCountUom, resolveCountUom, countDimsOf } from '@/lib/count-uom'
import { invalidatesTheoretical } from '@/lib/theoretical-cache'
import { seesItemMoney } from '@/lib/inventory-redact'
import { redactSummaryMoney } from '@/lib/count-redact'

export const dynamic = 'force-dynamic'


// GET /api/inventory/count/:id/quick?rcId=... → expected on-hand for live preview
export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  try { await requireSession() }
  catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
    throw e
  }

  const rcId = new URL(req.url).searchParams.get('rcId') || null

  const item = await prisma.inventoryItem.findUnique({ where: { id: params.id } })
  if (!item) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const expected = await computeExpectedForItem(params.id, rcId)
  if (!expected) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const dims = countDimsOf(item)
  // Default count unit, self-healing from the purchase format like the count routes.
  const countUom = resolveCountUom(dims) || item.baseUnit
  const expectedCount = convertBaseToCountUom(expected.expectedBase, countUom, dims)

  return NextResponse.json({
    expectedBase:  expected.expectedBase,
    expectedCount,
    countUom,
    lastCountDate: item.lastCountDate,
  })
}

// POST /api/inventory/count/:id/quick  body { countedQty, selectedUom, rcId }
// Records a single-item count as a 1-line, auto-finalized QUICK CountSession so
// it carries full snapshot + variance + allocation behaviour for free.
async function handlePOST(req: NextRequest, { params }: { params: { id: string } }) {
  let user
  try { user = await requireSession() }
  catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
    throw e
  }

  const body = await req.json().catch(() => null)
  const countedQty  = Number(body?.countedQty)
  const selectedUom = typeof body?.selectedUom === 'string' ? body.selectedUom : null
  const rcId        = typeof body?.rcId === 'string' && body.rcId ? body.rcId : null

  if (!Number.isFinite(countedQty) || countedQty < 0)
    return NextResponse.json({ error: 'countedQty must be a non-negative number' }, { status: 400 })
  if (!selectedUom)
    return NextResponse.json({ error: 'selectedUom is required' }, { status: 400 })
  // A quick count must target a specific RC (the UI disables it in the "All RCs"
  // view) — otherwise we can't know which stock pool to write.
  if (!rcId)
    return NextResponse.json({ error: 'Pick a revenue center to quick-count' }, { status: 400 })

  // Same kitchen write guard as the count-session routes.
  try { await assertRcWritable(user, rcId) }
  catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
    throw e
  }

  // Approving a count rewrites stock and food cost: managers only (2026-12-02).
  // Below MANAGER the quick count is saved and sent for sign-off instead.
  const canApprove = atLeast(user.role, 'MANAGER')
  const result = await recordQuickCount({
    itemId:      params.id,
    countedQty,
    selectedUom,
    rcId,
    countedBy:   user.name?.trim() || user.email,
    approve:     canApprove,
  })
  if (!result.ok) {
    // Same body the inline version returned: { error } plus, for an invalid
    // count unit, { message, itemName }.
    const failBody: Record<string, unknown> = { error: result.error }
    if (result.message  !== undefined) failBody.message  = result.message
    if (result.itemName !== undefined) failBody.itemName = result.itemName
    return NextResponse.json(failBody, { status: result.status })
  }

  if ('pending' in result) {
    return NextResponse.json({ ok: true, pending: true, sessionId: result.sessionId, expectedBase: result.expectedBase })
  }

  // Read back the locked variance for the UI ("you were X off").
  const line = await prisma.countLine.findFirst({
    where: { sessionId: result.sessionId },
    select: { variancePct: true, varianceCost: true, expectedQty: true },
  })

  // STAFF quick-counts too — the variance comes back in units and %, never $.
  const money = seesItemMoney(user.role)
  return NextResponse.json({
    ok:           true,
    sessionId:    result.sessionId,
    expectedBase: Number(line?.expectedQty ?? result.expectedBase),
    variancePct:  line?.variancePct  != null ? Number(line.variancePct)  : 0,
    varianceCost: !money ? null : line?.varianceCost != null ? Number(line.varianceCost) : 0,
    summary:      money ? result.summary : redactSummaryMoney(result.summary),
  })
}

// Stock-moving writes drop the cached theoretical-stock map (inventory list, cost chrome).
export const POST = invalidatesTheoretical(handlePOST)
