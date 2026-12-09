import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { atLeast } from '@/lib/roles'
import { resolveLocationRcIds } from '@/lib/rc-scope'
import { cleanNewPoint } from '@/lib/food-safety/points'
import { loadPoints, serializePoint } from '@/lib/food-safety/points-server'

export const dynamic = 'force-dynamic'

// ── GET /api/food-safety/points?rcId=&locationId=&date=YYYY-MM-DD&includeInactive= ──
// The dishwasher, sanitizer points and calibration checks a kitchen sees (its
// own + shared). With `date`, each carries that day's live readings. Switched-off
// points are listed only for MANAGER+ asking with includeInactive=true (Set up units).
export async function GET(req: NextRequest) {
  try {
    const user = await requireSession()
    const { searchParams } = new URL(req.url)
    const rcId = searchParams.get('rcId')
    const locationId = searchParams.get('locationId')
    const locRcIds = locationId ? await resolveLocationRcIds(user, locationId) : null
    const includeInactive = searchParams.get('includeInactive') === 'true' && atLeast(user.role, 'MANAGER')
    const points = await loadPoints(locRcIds ?? (rcId ? [rcId] : null), searchParams.get('date'), includeInactive)
    return NextResponse.json(points)
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/points GET]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

// ── POST /api/food-safety/points ──────────────────────────────────────────────
// Add a check point. MANAGER+. Body by kind:
//   DISHWASHER  { machine: 'HIGH_TEMP' | 'CHEMICAL', name?, checkTimes? }   one per kitchen
//   SANITIZER   { name, chemical, targetMin?, targetMax?, checkTimes? }
//   CALIBRATION { name?, weekday? }
// plus revenueCenterId (null = shared). Limits default from the machine / chemical.
export async function POST(req: NextRequest) {
  try {
    await requireSession('MANAGER')
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
    const c = cleanNewPoint(body)
    if (!c.ok) return NextResponse.json({ error: c.error }, { status: 400 })
    const revenueCenterId = typeof body?.revenueCenterId === 'string' && body.revenueCenterId ? body.revenueCenterId : null

    if (c.data.kind === 'DISHWASHER') {
      const has = await prisma.fsPoint.findFirst({ where: { kind: 'DISHWASHER', revenueCenterId }, select: { id: true } })
      if (has) return NextResponse.json({ error: 'This kitchen already has a dishwasher. Change its machine type instead.' }, { status: 409 })
    }
    const point = await prisma.fsPoint.create({ data: { ...c.data, revenueCenterId } })
    return NextResponse.json(serializePoint(point), { status: 201 })
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/points POST]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
