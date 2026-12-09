import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { cleanFinish } from '@/lib/food-safety/ph'
import { BATCH_INCLUDE, withRecipes } from '@/lib/food-safety/ph-server'

export const dynamic = 'force-dynamic'

// ── GET /api/food-safety/ph/[id] ──────────────────────────────────────────────
// One batch with every reading (voided ones marked) and their edit trails.
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    await requireSession()
    const b = await prisma.phBatch.findUnique({ where: { id: params.id }, include: BATCH_INCLUDE })
    if (!b) return NextResponse.json({ error: 'That batch no longer exists' }, { status: 404 })
    const [view] = await withRecipes([b])
    return NextResponse.json(view)
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/ph/[id] GET]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

// ── PATCH /api/food-safety/ph/[id] ────────────────────────────────────────────
// { finish: 'USED_UP' } — "Mark done / used up". Any signed-in cook; who and
// when are kept. A finished batch stays on the record and in the search.
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireSession()
    const c = cleanFinish((await req.json().catch(() => null)) as Record<string, unknown> | null)
    if (!c.ok) return NextResponse.json({ error: c.error }, { status: 400 })
    const b = await prisma.phBatch.findUnique({ where: { id: params.id }, select: { id: true, finishedAt: true } })
    if (!b) return NextResponse.json({ error: 'That batch no longer exists' }, { status: 404 })
    if (b.finishedAt) return NextResponse.json({ error: 'This batch is already finished' }, { status: 409 })
    const out = await prisma.phBatch.update({
      where: { id: b.id },
      data: { finishedAt: new Date(), finishedReason: c.data.reason, finishedById: user.id, finishedByName: user.name || user.email || null },
      include: BATCH_INCLUDE,
    })
    const [view] = await withRecipes([out])
    return NextResponse.json(view)
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/ph/[id] PATCH]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
