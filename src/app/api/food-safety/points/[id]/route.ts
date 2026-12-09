import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { cleanPointPatch } from '@/lib/food-safety/points'
import { serializePoint } from '@/lib/food-safety/points-server'

export const dynamic = 'force-dynamic'

// ── PATCH /api/food-safety/points/[id] ────────────────────────────────────────
// Change a check point. MANAGER+. Body: any of { name, isActive, checkTimes,
// machine (dishwasher), chemical / targetMin / targetMax (sanitizer), weekday
// (calibration) }. A point is never deleted: `isActive: false` switches it off
// and its readings stay on the record. Readings already saved keep the limit
// they were judged against.
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    await requireSession('MANAGER')
    const body = await req.json().catch(() => null)
    const existing = await prisma.fsPoint.findUnique({ where: { id: params.id } })
    if (!existing) return NextResponse.json({ error: 'That check point no longer exists' }, { status: 404 })
    const c = cleanPointPatch(
      { kind: existing.kind, chemical: existing.chemical, targetMin: existing.targetMin == null ? null : Number(existing.targetMin), targetMax: existing.targetMax == null ? null : Number(existing.targetMax), config: existing.config },
      body,
    )
    if (!c.ok) return NextResponse.json({ error: c.error }, { status: 400 })
    const point = await prisma.fsPoint.update({ where: { id: existing.id }, data: c.data })
    return NextResponse.json(serializePoint(point))
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/points PATCH]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
