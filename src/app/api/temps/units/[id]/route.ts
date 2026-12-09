import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { serializeUnit } from '@/lib/temps/units'
import { parseCheckTimes, parseRecheckMin } from '@/lib/alarms/rules'

export const dynamic = 'force-dynamic'

// ── PATCH /api/temps/units/[id] ───────────────────────────────────────────────
// Edit name and/or safe range. Pass null (or '') for a one-sided limit.
// `isActive: true` switches a switched-off unit back on (DELETE switches it off). MANAGER+.
export async function PATCH(
  req: NextRequest,
  { params }: { params: { id: string } },
) {
  try {
    await requireSession('MANAGER')
    const body = await req.json()
    const data: Record<string, unknown> = {}

    if (body.name !== undefined) {
      const n = String(body.name).trim()
      if (!n) return NextResponse.json({ error: 'name cannot be empty' }, { status: 400 })
      data.name = n
    }
    if (body.safeMin !== undefined) data.safeMin = body.safeMin === null || body.safeMin === '' ? null : Number(body.safeMin)
    if (body.safeMax !== undefined) data.safeMax = body.safeMax === null || body.safeMax === '' ? null : Number(body.safeMax)
    if (body.sortOrder !== undefined) data.sortOrder = Number(body.sortOrder)
    if (body.isActive !== undefined) {
      if (typeof body.isActive !== 'boolean') return NextResponse.json({ error: 'isActive must be true or false' }, { status: 400 })
      data.isActive = body.isActive
    }
    if (body.checkTimes !== undefined) {
      const t = parseCheckTimes(body.checkTimes)
      if (t === undefined) return NextResponse.json({ error: 'Check times must be like 10:00, 15:00' }, { status: 400 })
      data.checkTimes = t
    }
    if (body.recheckMin !== undefined) {
      const r = parseRecheckMin(body.recheckMin)
      if (r === undefined) return NextResponse.json({ error: 'Re-check must be 5 to 240 minutes, or off' }, { status: 400 })
      data.recheckMin = r
    }

    const unit = await prisma.tempUnit.update({ where: { id: params.id }, data })

    return NextResponse.json(serializeUnit(unit))
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[temps/units PATCH]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

// ── DELETE /api/temps/units/[id] ──────────────────────────────────────────────
// Soft delete — readings stay in the History record. MANAGER+.
export async function DELETE(
  _req: NextRequest,
  { params }: { params: { id: string } },
) {
  try {
    await requireSession('MANAGER')
    await prisma.tempUnit.update({ where: { id: params.id }, data: { isActive: false } })
    return NextResponse.json({ ok: true })
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[temps/units DELETE]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
