import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { cleanPhotoUrl } from '@/lib/photo-url'
import { cleanPesticide } from '@/lib/food-safety/pest'

export const dynamic = 'force-dynamic'

// ── POST /api/food-safety/pest/pesticides ─────────────────────────────────────
// Add a pesticide kept on site (MANAGER+).
// Body: { product, form?, storedWhere, sdsUrl?, sdsName?, revenueCenterId? }
export async function POST(req: NextRequest) {
  try {
    await requireSession('MANAGER')
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
    const c = cleanPesticide(body, cleanPhotoUrl)
    if (!c.ok) return NextResponse.json({ error: c.error }, { status: 400 })
    let revenueCenterId = typeof body?.revenueCenterId === 'string' && body.revenueCenterId ? body.revenueCenterId : null
    if (revenueCenterId && !(await prisma.revenueCenter.findUnique({ where: { id: revenueCenterId }, select: { id: true } }))) revenueCenterId = null
    const p = await prisma.pesticide.create({ data: { ...c.data, revenueCenterId } })
    return NextResponse.json(p, { status: 201 })
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/pest/pesticides POST]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
