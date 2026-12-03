import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { isRcInScope } from '@/lib/rc-scope'
import {
  buildConsumptionMap, buildPurchaseMap, buildWastageMap, buildPrepMap, buildTransferMap, buildCountFinalizedMap,
} from '@/lib/count-expected'
import type { LedgerEvent } from '@/lib/ledger-balance'
import { summarizeEvidence, type LineEvidence } from '@/lib/count/evidence'

export const dynamic = 'force-dynamic'

const MAX_LINES = 20

/**
 * GET /api/count/sessions/:id/evidence?lineIds=a,b — what moved each line's item
 * since its last count, up to the end of this count's day. LEAD+ only: the
 * quantities would let a cook work out the expected number (cooks count blind).
 */
export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  let user
  try { user = await requireSession('LEAD') }
  catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
    throw e
  }
  const session = await prisma.countSession.findUnique({ where: { id: params.id }, select: { revenueCenterId: true, sessionDate: true } })
  if (!session) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (session.revenueCenterId && !(await isRcInScope(user, session.revenueCenterId))) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }

  const lineIds = (new URL(req.url).searchParams.get('lineIds') ?? '').split(',').filter(Boolean).slice(0, MAX_LINES)
  if (!lineIds.length) return NextResponse.json({})
  const lines = await prisma.countLine.findMany({
    where: { id: { in: lineIds }, sessionId: params.id },
    select: { id: true, inventoryItemId: true, inventoryItem: { select: { lastCountDate: true } } },
  })
  const itemIds = [...new Set(lines.map(l => l.inventoryItemId))]
  if (!itemIds.length) return NextResponse.json({})

  // Window per item: since its last count (this count isn't approved yet, so that's
  // the previous one) up to the end of this count's own day.
  const cutoff = new Map<string, Date>()
  for (const l of lines) if (l.inventoryItem.lastCountDate) cutoff.set(l.inventoryItemId, l.inventoryItem.lastCountDate)
  const since = [...cutoff.values()].sort((a, b) => a.getTime() - b.getTime())[0] ?? new Date(0)
  const until = new Date(session.sessionDate.getTime() + 24 * 60 * 60 * 1000 - 1)
  const rcId = session.revenueCenterId

  const events = new Map<string, LedgerEvent[]>()
  const sink = { push: (e: LedgerEvent) => { const a = events.get(e.itemId) ?? []; a.push(e); events.set(e.itemId, a) } }
  const [finalizedAt, prepOutputs] = await Promise.all([
    buildCountFinalizedMap(itemIds),
    prisma.recipe.findMany({ where: { type: 'PREP', inventoryItemId: { in: itemIds } }, select: { inventoryItemId: true } }),
  ])
  // Only keep the previous count's finalize moment — never this session's.
  for (const [id, f] of finalizedAt) { const c = cutoff.get(id); if (!c || f.getTime() < c.getTime()) finalizedAt.delete(id) }
  await Promise.all([
    buildConsumptionMap(since, rcId, cutoff, until, sink, itemIds),
    buildPurchaseMap(since, rcId, cutoff, until, sink, itemIds),
    buildWastageMap(since, itemIds, rcId, cutoff, until, sink),
    buildPrepMap(since, rcId, cutoff, finalizedAt, until, sink, itemIds),
    buildTransferMap(since, rcId, cutoff, finalizedAt, until, sink, itemIds),
  ])
  const made = new Set(prepOutputs.map(r => r.inventoryItemId))

  const out: Record<string, LineEvidence> = {}
  for (const l of lines) out[l.id] = summarizeEvidence(events.get(l.inventoryItemId) ?? [], made.has(l.inventoryItemId))
  return NextResponse.json(out, { headers: { 'Cache-Control': 'no-store' } })
}
