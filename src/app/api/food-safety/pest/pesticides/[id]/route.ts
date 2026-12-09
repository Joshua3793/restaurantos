import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { cleanPhotoUrl } from '@/lib/photo-url'
import { cleanPesticide } from '@/lib/food-safety/pest'

export const dynamic = 'force-dynamic'

// ── PATCH /api/food-safety/pest/pesticides/[id] ───────────────────────────────
// MANAGER+. Either { isActive } (switch off / back on — a pesticide is never
// deleted) or the whole form again.
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    await requireSession('MANAGER')
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
    const p = await prisma.pesticide.findUnique({ where: { id: params.id }, select: { id: true } })
    if (!p) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (body && typeof body.isActive === 'boolean' && Object.keys(body).length === 1) {
      return NextResponse.json(await prisma.pesticide.update({ where: { id: p.id }, data: { isActive: body.isActive } }))
    }
    const c = cleanPesticide(body, cleanPhotoUrl)
    if (!c.ok) return NextResponse.json({ error: c.error }, { status: 400 })
    return NextResponse.json(await prisma.pesticide.update({ where: { id: p.id }, data: c.data }))
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/pest/pesticides PATCH]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
