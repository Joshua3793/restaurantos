import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { isRcInScope } from '@/lib/rc-scope'
import { prepDayKey } from '@/lib/prep-day'
import { PRICING_SELECT } from '@/lib/item-model'
import { lastCost } from '@/lib/cost-basis'
import { addDays, toDay } from '@/lib/count/day'
import { buildInsights } from '@/lib/count/insights'
import { buildCountHome } from '@/lib/count/home-data'

export const dynamic = 'force-dynamic'

// GET /api/count/insights?rcId=&days=30|90|365 — MANAGER+ (it is all $).
export async function GET(req: NextRequest) {
  let user
  try { user = await requireSession('MANAGER') }
  catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
    throw e
  }
  const sp = new URL(req.url).searchParams
  const rcId = sp.get('rcId')
  if (!rcId) return NextResponse.json({ error: 'rcId is required' }, { status: 400 })
  if (!(await isRcInScope(user, rcId))) return NextResponse.json({ error: 'Not in your scope' }, { status: 403 })
  const days = [30, 90, 365].includes(Number(sp.get('days'))) ? Number(sp.get('days')) : 90
  const today = prepDayKey()
  const from = new Date(`${addDays(today, -days)}T00:00:00Z`)

  const sessions = await prisma.countSession.findMany({
    where: { revenueCenterId: rcId, status: 'FINALIZED', type: { not: 'QUICK' }, sessionDate: { gte: from } },
    select: { id: true, type: true, sessionDate: true },
  })
  const lines = sessions.length ? await prisma.countLine.findMany({
    where: { sessionId: { in: sessions.map(s => s.id) }, skipped: false, countedQty: { not: null } },
    select: { sessionId: true, inventoryItemId: true, varianceCost: true, variancePct: true, countedQtyBase: true, priceAtCount: true, carriedForward: true },
  }) : []
  const itemIds = [...new Set(lines.map(l => l.inventoryItemId))]

  const [items, prepOutputs, used, home, stocked] = await Promise.all([
    prisma.inventoryItem.findMany({ where: { id: { in: itemIds } }, select: { id: true, itemName: true, usedOnArrival: true } }),
    prisma.recipe.findMany({ where: { type: 'PREP', inventoryItemId: { in: itemIds } }, select: { inventoryItemId: true } }),
    prisma.recipeIngredient.findMany({ where: { inventoryItemId: { in: itemIds } }, select: { inventoryItemId: true }, distinct: ['inventoryItemId'] }),
    buildCountHome(rcId, today),
    prisma.inventoryItem.findMany({
      where: { isActive: true, isStocked: true, revenueCenters: { some: { revenueCenterId: rcId } } },
      select: { id: true, ...PRICING_SELECT },
    }),
  ])
  const made = new Set(prepOutputs.map(r => r.inventoryItemId))
  const inRecipe = new Set(used.map(r => r.inventoryItemId))

  const insights = buildInsights({
    sessions: sessions.map(s => ({ id: s.id, type: s.type, day: toDay(s.sessionDate) })),
    lines: lines.map(l => ({
      sessionId: l.sessionId, itemId: l.inventoryItemId,
      varianceCost: Number(l.varianceCost ?? 0), variancePct: Number(l.variancePct ?? 0),
      countedValue: Number(l.countedQtyBase ?? 0) * Number(l.priceAtCount ?? 0),
      carriedForward: l.carriedForward,
    })),
    items: items.map(i => ({ id: i.id, name: i.itemName, usedOnArrival: i.usedOnArrival, isPrepOutput: made.has(i.id), inRecipe: inRecipe.has(i.id) })),
  })

  return NextResponse.json({
    days, ...insights,
    hotSetSize: home.hotSetSize,
    countedLast30: home.health.countedLast30,
    stocked: home.health.stocked,
    never: home.health.never,
    zeroPrice: stocked.filter(i => !(lastCost(i) > 0)).length,
  }, { headers: { 'Cache-Control': 'no-store' } })
}
