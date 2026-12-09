import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { cleanReason } from '@/lib/food-safety/honest'
import { cleanPhValue, NOTE_MAX } from '@/lib/food-safety/ph'
import { READING_INCLUDE, serializeReading } from '@/lib/food-safety/ph-server'

export const dynamic = 'force-dynamic'

// ── PATCH /api/food-safety/ph/readings/[id] ───────────────────────────────────
// Change a reading without losing what it was. Body: { ph?, note?, reason? }.
//   ph   — MANAGER+, always with a reason; the old number is kept in an edit row.
//   note — anyone signed in may add the FIRST one; replacing or clearing needs a reason.
// A voided reading cannot be edited (409). An unchanged value is 400.
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const body = (await req.json().catch(() => null)) as { ph?: unknown; note?: unknown; reason?: unknown } | null
    const wantsPh = body?.ph !== undefined
    const wantsNote = body != null && 'note' in body
    const user = await requireSession(wantsPh ? 'MANAGER' : undefined)

    const reading = await prisma.phReading.findUnique({ where: { id: params.id } })
    if (!reading) return NextResponse.json({ error: 'That reading no longer exists' }, { status: 404 })
    if (reading.voidedAt) return NextResponse.json({ error: 'This reading was voided' }, { status: 409 })

    const oldPh = Number(reading.ph)
    let newPh = oldPh
    if (wantsPh) {
      const v = cleanPhValue(body!.ph)
      if (v == null) return NextResponse.json({ error: 'That pH is not believable' }, { status: 400 })
      newPh = v
    }
    const oldNote = reading.note && reading.note.trim() ? reading.note : null
    const newNote = wantsNote ? (typeof body!.note === 'string' && body!.note.trim() ? body!.note.trim().slice(0, NOTE_MAX) : null) : oldNote
    const phChanged = newPh !== oldPh
    const noteChanged = newNote !== oldNote
    if (!phChanged && !noteChanged) return NextResponse.json({ error: 'Nothing changed' }, { status: 400 })

    const noteIsEdit = noteChanged && oldNote !== null
    let reason = ''
    if (phChanged || noteIsEdit) {
      const r = cleanReason(body?.reason)
      if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 })
      reason = r.reason
    }
    const who = { editedById: user.id, editedByName: user.name || user.email || 'Unknown' }

    const out = await prisma.$transaction(async tx => {
      await tx.phReading.update({ where: { id: reading.id }, data: { ...(phChanged ? { ph: newPh } : {}), ...(noteChanged ? { note: newNote } : {}) } })
      if (phChanged) await tx.phReadingEdit.create({ data: { readingId: reading.id, field: 'ph', oldValue: String(oldPh), newValue: String(newPh), reason, ...who } })
      if (noteIsEdit) await tx.phReadingEdit.create({ data: { readingId: reading.id, field: 'note', oldValue: oldNote, newValue: newNote, reason, ...who } })
      return tx.phReading.findUniqueOrThrow({ where: { id: reading.id }, include: READING_INCLUDE })
    })
    return NextResponse.json(serializeReading(out))
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/ph/readings PATCH]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

// ── DELETE /api/food-safety/ph/readings/[id] ──────────────────────────────────
// Void a wrong reading. LEAD+. Body: { reason } (3 to 200 characters). The row
// is NEVER removed: it is stamped who, when and why and stops counting, so the
// readings after it are judged again without it. A batch a Discard finished
// stays finished: that records what the cook did.
export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireSession('LEAD')
    const r = cleanReason(((await req.json().catch(() => null)) as { reason?: unknown } | null)?.reason)
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 })
    const reading = await prisma.phReading.findUnique({ where: { id: params.id }, select: { id: true, voidedAt: true } })
    if (!reading) return NextResponse.json({ error: 'That reading no longer exists' }, { status: 404 })
    if (reading.voidedAt) return NextResponse.json({ ok: true, alreadyVoided: true })
    await prisma.phReading.update({
      where: { id: reading.id },
      data: { voidedAt: new Date(), voidedById: user.id, voidedByName: user.name || user.email || 'Unknown', voidReason: r.reason },
    })
    return NextResponse.json({ ok: true })
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/ph/readings DELETE]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
