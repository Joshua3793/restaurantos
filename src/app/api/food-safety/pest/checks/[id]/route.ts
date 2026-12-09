import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { cleanReason } from '@/lib/food-safety/honest'
import { whoOf } from '@/lib/food-safety/pest-server'

export const dynamic = 'force-dynamic'

// ── DELETE /api/food-safety/pest/checks/[id] ──────────────────────────────────
// Void a daily check (LEAD+, with a reason). Nothing is deleted: the check, its
// lines and the sightings it made stay on the record, marked voided. The day
// is free for a new check.
export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireSession('LEAD')
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
    const r = cleanReason(body?.reason)
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 })
    const c = await prisma.pestCheck.findUnique({ where: { id: params.id }, select: { id: true, voidedAt: true } })
    if (!c) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (c.voidedAt) return NextResponse.json({ error: 'Already voided' }, { status: 409 })
    await prisma.pestCheck.update({
      where: { id: c.id },
      data: { voidedAt: new Date(), voidedById: user.id, voidedByName: whoOf(user), voidReason: r.reason },
    })
    return NextResponse.json({ ok: true })
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/pest/checks DELETE]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
