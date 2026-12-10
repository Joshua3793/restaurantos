import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { atLeast } from '@/lib/roles'
import { cleanReason } from '@/lib/food-safety/honest'
import { sightingChange } from '@/lib/food-safety/pest'
import { sightingOut, whoOf } from '@/lib/food-safety/pest-server'

export const dynamic = 'force-dynamic'

// ── PATCH /api/food-safety/pest/sightings/[id] ────────────────────────────────
// One change at a time: { what } | { where } | { action }, plus `reason`.
// Adding the first action is the follow-up: anyone, no reason. Changing
// anything already written is a correction: MANAGER+, with a reason. Either
// way the old and new values are kept (PestRecordEdit).
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireSession()
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
    const s = await prisma.pestSighting.findUnique({ where: { id: params.id } })
    if (!s) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (s.voidedAt) return NextResponse.json({ error: 'This sighting was voided' }, { status: 409 })
    const ch = sightingChange(s, body)
    if (!ch.ok) return NextResponse.json({ error: ch.error }, { status: 400 })
    let reason: string | null = null
    if (ch.data.needsReason) {
      if (!atLeast(user.role, 'MANAGER')) return NextResponse.json({ error: 'Only a manager can change what is written' }, { status: 403 })
      const r = cleanReason(body?.reason)
      if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 })
      reason = r.reason
    }
    const { field, value } = ch.data
    const updated = await prisma.$transaction(async tx => {
      await tx.pestRecordEdit.create({
        data: { sightingId: s.id, field, oldValue: s[field], newValue: value, reason, editedById: user.id, editedByName: whoOf(user) },
      })
      return tx.pestSighting.update({ where: { id: s.id }, data: { [field]: value }, include: { edits: { orderBy: { editedAt: 'asc' } } } })
    })
    return NextResponse.json(sightingOut(updated))
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/pest/sightings PATCH]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

// ── DELETE /api/food-safety/pest/sightings/[id] ───────────────────────────────
// Void (LEAD+, with a reason). The sighting stays on the record, marked voided.
export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireSession('LEAD')
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
    const r = cleanReason(body?.reason)
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 })
    const s = await prisma.pestSighting.findUnique({ where: { id: params.id }, select: { id: true, voidedAt: true } })
    if (!s) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (s.voidedAt) return NextResponse.json({ error: 'Already voided' }, { status: 409 })
    await prisma.pestSighting.update({ where: { id: s.id }, data: { voidedAt: new Date(), voidedById: user.id, voidedByName: whoOf(user), voidReason: r.reason } })
    return NextResponse.json({ ok: true })
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/pest/sightings DELETE]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
