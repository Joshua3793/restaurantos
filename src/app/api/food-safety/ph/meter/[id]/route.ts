import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { cleanReason } from '@/lib/food-safety/honest'

export const dynamic = 'force-dynamic'

// ── DELETE /api/food-safety/ph/meter/[id] ─────────────────────────────────────
// Void a wrong calibration. LEAD+, with a reason. Never removed; log it again instead.
export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireSession('LEAD')
    const r = cleanReason(((await req.json().catch(() => null)) as { reason?: unknown } | null)?.reason)
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 })
    const c = await prisma.phMeterCheck.findUnique({ where: { id: params.id }, select: { id: true, voidedAt: true } })
    if (!c) return NextResponse.json({ error: 'That check no longer exists' }, { status: 404 })
    if (c.voidedAt) return NextResponse.json({ ok: true, alreadyVoided: true })
    await prisma.phMeterCheck.update({
      where: { id: c.id },
      data: { voidedAt: new Date(), voidedById: user.id, voidedByName: user.name || user.email || 'Unknown', voidReason: r.reason },
    })
    return NextResponse.json({ ok: true })
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/ph/meter DELETE]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
