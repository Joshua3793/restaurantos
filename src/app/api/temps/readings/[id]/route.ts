import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { cleanReason } from '@/lib/food-safety/honest'

export const dynamic = 'force-dynamic'

const NOTE_MAX = 200

const editOut = (e: { field: string; oldValue: string | null; newValue: string | null; reason: string; editedByName: string; editedAt: Date }) => ({
  field: e.field, oldValue: e.oldValue, newValue: e.newValue, reason: e.reason, editedByName: e.editedByName, editedAt: e.editedAt,
})

// ── PATCH /api/temps/readings/[id] ────────────────────────────────────────────
// Change a reading without losing what it was. Body: { temp?, note?, reason? }.
//   temp  — MANAGER+, always needs a reason; the old value is kept in an edit row.
//   note  — the corrective action. Anyone signed in may add the FIRST one (no
//           reason, no edit row). Replacing or clearing one needs a reason and
//           keeps the old text in an edit row.
// A voided reading cannot be edited (409). An unchanged value is 400.
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const body = (await req.json().catch(() => null)) as { temp?: unknown; note?: unknown; reason?: unknown } | null
    const wantsTemp = body?.temp !== undefined
    const wantsNote = body != null && 'note' in body
    const user = await requireSession(wantsTemp ? 'MANAGER' : undefined)

    if (wantsTemp && (body!.temp === null || body!.temp === '' || Number.isNaN(Number(body!.temp)))) {
      return NextResponse.json({ error: 'temp must be a number' }, { status: 400 })
    }
    const reading = await prisma.tempReading.findUnique({
      where: { id: params.id },
      select: { id: true, temp: true, note: true, voidedAt: true },
    })
    if (!reading) return NextResponse.json({ error: 'That reading no longer exists' }, { status: 404 })
    if (reading.voidedAt) return NextResponse.json({ error: 'This reading was voided' }, { status: 409 })

    const oldTemp = Number(reading.temp)
    const newTemp = wantsTemp ? Number(body!.temp) : oldTemp
    const oldNote = reading.note && reading.note.trim() ? reading.note : null
    const newNote = wantsNote
      ? (typeof body!.note === 'string' && body!.note.trim() ? body!.note.trim().slice(0, NOTE_MAX) : null)
      : oldNote
    const tempChanged = newTemp !== oldTemp
    const noteChanged = newNote !== oldNote
    if (!tempChanged && !noteChanged) return NextResponse.json({ error: 'Nothing changed' }, { status: 400 })

    // The first corrective action is part of the reading; everything else is an edit.
    const noteIsEdit = noteChanged && oldNote !== null
    let reason = ''
    if (tempChanged || noteIsEdit) {
      const r = cleanReason(body?.reason)
      if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 })
      reason = r.reason
    }
    const who = { editedById: user.id, editedByName: user.name || user.email || 'Unknown' }

    const out = await prisma.$transaction(async tx => {
      const updated = await tx.tempReading.update({
        where: { id: reading.id },
        data: { ...(tempChanged ? { temp: newTemp } : {}), ...(noteChanged ? { note: newNote } : {}) },
        select: { id: true, temp: true, note: true },
      })
      if (tempChanged) {
        await tx.tempReadingEdit.create({
          data: { readingId: reading.id, field: 'temp', oldValue: String(oldTemp), newValue: String(newTemp), reason, ...who },
        })
      }
      if (noteIsEdit) {
        await tx.tempReadingEdit.create({
          data: { readingId: reading.id, field: 'note', oldValue: oldNote, newValue: newNote, reason, ...who },
        })
      }
      const edits = await tx.tempReadingEdit.findMany({ where: { readingId: reading.id }, orderBy: { editedAt: 'asc' } })
      return { updated, edits }
    })

    return NextResponse.json({ id: out.updated.id, temp: Number(out.updated.temp), note: out.updated.note, edits: out.edits.map(editOut) })
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[temps/readings PATCH]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

// ── DELETE /api/temps/readings/[id] ───────────────────────────────────────────
// Void a wrong reading. LEAD+. Body: { reason } (3 to 200 characters).
// The row is NEVER removed: it is stamped who, when and why, and stops counting
// as a check done. Voiding an already-voided reading is fine and changes nothing.
export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireSession('LEAD')
    const body = (await req.json().catch(() => null)) as { reason?: unknown } | null
    const r = cleanReason(body?.reason)
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 })

    const reading = await prisma.tempReading.findUnique({ where: { id: params.id }, select: { id: true, voidedAt: true } })
    if (!reading) return NextResponse.json({ error: 'That reading no longer exists' }, { status: 404 })
    if (reading.voidedAt) return NextResponse.json({ ok: true, alreadyVoided: true })

    await prisma.tempReading.update({
      where: { id: reading.id },
      data: { voidedAt: new Date(), voidedById: user.id, voidedByName: user.name || user.email || 'Unknown', voidReason: r.reason },
    })
    return NextResponse.json({ ok: true })
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[temps/readings DELETE]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
