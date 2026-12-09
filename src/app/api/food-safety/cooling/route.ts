import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { atLeast } from '@/lib/roles'
import { resolveLocationRcIds } from '@/lib/rc-scope'
import { pacificDate, pacificHHMM } from '@/lib/checklists/rules'
import { cleanStart } from '@/lib/food-safety/cooling'
import { BATCH_INCLUDE, loadBatches, serializeBatch } from '@/lib/food-safety/cooling-server'

export const dynamic = 'force-dynamic'

const DAY_MS = 24 * 60 * 60 * 1000
/** 'YYYY-MM-DD' restaurant day → its first moment (fixed UTC-7, src/lib/restaurant-tz.ts). */
function dayStart(ymd: string | null): Date | null {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return null
  const [y, m, d] = ymd.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d, 7))
}

// ── GET /api/food-safety/cooling?rcId=&locationId=&from=&to=&days=&open=only&includeVoided= ──
// Default (Temperatures): every batch still cooling plus every batch started in
// the last `days` (7). `open=only`: just the ones cooling now (the prep To Do).
// `from` / `to` (restaurant days, inclusive): History's window, open ones not
// added. Voided readings only for MANAGER+ asking for them.
export async function GET(req: NextRequest) {
  try {
    const user = await requireSession()
    const sp = new URL(req.url).searchParams
    const locationId = sp.get('locationId')
    const rcId = sp.get('rcId')
    const rcIds = locationId ? await resolveLocationRcIds(user, locationId) : rcId ? [rcId] : null
    const includeVoided = sp.get('includeVoided') === 'true' && atLeast(user.role, 'MANAGER')

    if (sp.get('open') === 'only') {
      const list = await loadBatches({ rcIds, openOnly: true })
      return NextResponse.json(list)
    }
    const from = dayStart(sp.get('from'))
    const to = dayStart(sp.get('to'))
    if (from || to || sp.get('history') === 'true') {
      const list = await loadBatches({ rcIds, since: from, until: to ? new Date(to.getTime() + DAY_MS) : null, includeVoided })
      return NextResponse.json(list)
    }
    const days = Math.min(Math.max(Number(sp.get('days')) || 7, 1), 31)
    const list = await loadBatches({ rcIds, since: new Date(Date.now() - days * DAY_MS), openToo: true, includeVoided })
    return NextResponse.json(list)
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/cooling GET]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

// ── POST /api/food-safety/cooling ─────────────────────────────────────────────
// Start a batch. Any signed-in cook. Body:
//   { itemName, method, startTemp, quantity?, revenueCenterId?, prepLogId?, prepItemId?, recipeId? }
// THE SERVER SETS THE TIME: the batch starts now, and its START reading is
// written in the same transaction from the temperature the cook entered.
// From Prep (`prepLogId`), the kitchen and the item come from the prep log,
// and a log already running for that batch is refused (409, its id returned).
export async function POST(req: NextRequest) {
  try {
    const user = await requireSession()
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
    const c = cleanStart(body)
    if (!c.ok) return NextResponse.json({ error: c.error }, { status: 400 })
    const d = c.data

    let revenueCenterId = typeof body?.revenueCenterId === 'string' && body.revenueCenterId ? body.revenueCenterId : null
    let prepItemId = d.prepItemId
    if (d.prepLogId) {
      const log = await prisma.prepLog.findUnique({ where: { id: d.prepLogId }, select: { id: true, prepItemId: true, revenueCenterId: true } })
      if (!log) return NextResponse.json({ error: 'That prep batch no longer exists' }, { status: 404 })
      revenueCenterId = log.revenueCenterId
      prepItemId = log.prepItemId
      const running = await prisma.coolingBatch.findFirst({ where: { prepLogId: log.id, status: 'COOLING' }, select: { id: true } })
      if (running) return NextResponse.json({ error: 'A cooling log is already running for this batch', id: running.id }, { status: 409 })
    }
    if (revenueCenterId) {
      const rc = await prisma.revenueCenter.findUnique({ where: { id: revenueCenterId }, select: { id: true } })
      if (!rc) revenueCenterId = null
    }

    const now = new Date()
    const who = user.name || user.email || null
    const batch = await prisma.$transaction(async tx => {
      const b = await tx.coolingBatch.create({
        data: {
          itemName: d.itemName, quantity: d.quantity, method: d.method, startTemp: d.startTemp, startedAt: now,
          startedById: user.id, startedByName: who, revenueCenterId, prepItemId, recipeId: d.recipeId, prepLogId: d.prepLogId,
        },
      })
      await tx.coolingReading.create({
        data: {
          batchId: b.id, stage: 'START', temp: d.startTemp, limitMax: null, readAt: now,
          logDate: pacificDate(now), time: pacificHHMM(now), recordedById: user.id, recordedBy: who,
        },
      })
      return tx.coolingBatch.findUniqueOrThrow({ where: { id: b.id }, include: BATCH_INCLUDE })
    })
    return NextResponse.json(serializeBatch(batch), { status: 201 })
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/cooling POST]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
