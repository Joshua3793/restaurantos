import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { pacificDate } from '@/lib/checklists/rules'
import { cleanPhotoUrl } from '@/lib/photo-url'
import { cleanReason } from '@/lib/food-safety/honest'
import { cleanVisit, visitChanges } from '@/lib/food-safety/pest'
import { visitOut, whoOf } from '@/lib/food-safety/pest-server'

export const dynamic = 'force-dynamic'

// ── PATCH /api/food-safety/pest/visits/[id] ───────────────────────────────────
// Edit a visit (MANAGER+): the whole form again plus a `reason`. Every field
// that changed is kept as old / new (PestRecordEdit).
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireSession('MANAGER')
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
    const v = await prisma.pestVisit.findUnique({ where: { id: params.id } })
    if (!v) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (v.voidedAt) return NextResponse.json({ error: 'This visit was voided' }, { status: 409 })
    const c = cleanVisit(body, pacificDate(new Date()), cleanPhotoUrl)
    if (!c.ok) return NextResponse.json({ error: c.error }, { status: 400 })
    const changes = visitChanges(v, c.data)
    if (changes.length === 0) return NextResponse.json({ error: 'Nothing changed' }, { status: 400 })
    const r = cleanReason(body?.reason)
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 })
    const updated = await prisma.$transaction(async tx => {
      await tx.pestRecordEdit.createMany({
        data: changes.map(ch => ({ visitId: v.id, ...ch, reason: r.reason, editedById: user.id, editedByName: whoOf(user) })),
      })
      return tx.pestVisit.update({ where: { id: v.id }, data: c.data, include: { edits: { orderBy: { editedAt: 'asc' } } } })
    })
    return NextResponse.json(visitOut(updated))
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/pest/visits PATCH]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

// ── DELETE /api/food-safety/pest/visits/[id] ──────────────────────────────────
// Void (MANAGER+, with a reason). The visit stays on the record, marked voided.
export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireSession('MANAGER')
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
    const r = cleanReason(body?.reason)
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 })
    const v = await prisma.pestVisit.findUnique({ where: { id: params.id }, select: { id: true, voidedAt: true } })
    if (!v) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (v.voidedAt) return NextResponse.json({ error: 'Already voided' }, { status: 409 })
    await prisma.pestVisit.update({ where: { id: v.id }, data: { voidedAt: new Date(), voidedById: user.id, voidedByName: whoOf(user), voidReason: r.reason } })
    return NextResponse.json({ ok: true })
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/pest/visits DELETE]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
