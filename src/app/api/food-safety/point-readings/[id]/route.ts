import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { cleanReason } from '@/lib/food-safety/honest'
import { CHEMICALS } from '@/lib/food-safety/points'

export const dynamic = 'force-dynamic'

const NOTE_MAX = 200

const editOut = (e: { field: string; oldValue: string | null; newValue: string | null; reason: string; editedByName: string; editedAt: Date }) => ({
  field: e.field, oldValue: e.oldValue, newValue: e.newValue, reason: e.reason, editedByName: e.editedByName, editedAt: e.editedAt,
})

const numIn = (raw: unknown): number | null => {
  if (raw == null || raw === '' || typeof raw === 'boolean') return null
  const n = Number(raw)
  return Number.isFinite(n) ? n : null
}

// ── PATCH /api/food-safety/point-readings/[id] ────────────────────────────────
// Change a reading without losing what it was. Body: { value?, washTemp?, note?, reason? }.
//   value / washTemp — MANAGER+, always need a reason; the old number is kept in an edit row.
//   note — the corrective action. Anyone signed in may add the FIRST one (no
//          reason, no edit row). Replacing or clearing one needs a reason.
// A voided reading cannot be edited (409). An unchanged value is 400.
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const body = (await req.json().catch(() => null)) as { value?: unknown; washTemp?: unknown; note?: unknown; reason?: unknown } | null
    const wantsValue = body?.value !== undefined
    const wantsWash = body?.washTemp !== undefined
    const wantsNote = body != null && 'note' in body
    const user = await requireSession(wantsValue || wantsWash ? 'MANAGER' : undefined)

    const reading = await prisma.fsPointReading.findUnique({
      where: { id: params.id },
      select: { id: true, value: true, washTemp: true, note: true, unit: true, voidedAt: true, point: { select: { kind: true } } },
    })
    if (!reading) return NextResponse.json({ error: 'That reading no longer exists' }, { status: 404 })
    if (reading.voidedAt) return NextResponse.json({ error: 'This reading was voided' }, { status: 409 })

    const oldValue = Number(reading.value)
    const oldWash = reading.washTemp == null ? null : Number(reading.washTemp)
    let newValue = oldValue
    let newWash = oldWash
    if (wantsValue) {
      const v = numIn(body!.value)
      if (v == null) return NextResponse.json({ error: 'The reading must be a number' }, { status: 400 })
      // A strip reading stays a value a strip can show; a temperature stays believable.
      const onAStrip = Object.values(CHEMICALS).some(c => c.strip.includes(v))
      if (reading.unit === 'PPM' ? !onAStrip : v < -50 || v > 150) return NextResponse.json({ error: 'That reading is not believable' }, { status: 400 })
      newValue = v
    }
    if (wantsWash) {
      const w = numIn(body!.washTemp)
      if (reading.point.kind !== 'DISHWASHER' || w == null || w < 0 || w > 120) {
        return NextResponse.json({ error: 'The wash temperature must be a number' }, { status: 400 })
      }
      newWash = w
    }
    const oldNote = reading.note && reading.note.trim() ? reading.note : null
    const newNote = wantsNote
      ? (typeof body!.note === 'string' && body!.note.trim() ? body!.note.trim().slice(0, NOTE_MAX) : null)
      : oldNote
    const valueChanged = newValue !== oldValue
    const washChanged = newWash !== oldWash
    const noteChanged = newNote !== oldNote
    if (!valueChanged && !washChanged && !noteChanged) return NextResponse.json({ error: 'Nothing changed' }, { status: 400 })

    // The first corrective action is part of the reading; everything else is an edit.
    const noteIsEdit = noteChanged && oldNote !== null
    let reason = ''
    if (valueChanged || washChanged || noteIsEdit) {
      const r = cleanReason(body?.reason)
      if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 })
      reason = r.reason
    }
    const who = { editedById: user.id, editedByName: user.name || user.email || 'Unknown' }
    const edits: { field: string; oldValue: string | null; newValue: string | null }[] = []
    if (valueChanged) edits.push({ field: 'value', oldValue: String(oldValue), newValue: String(newValue) })
    if (washChanged) edits.push({ field: 'washTemp', oldValue: oldWash == null ? null : String(oldWash), newValue: String(newWash) })
    if (noteIsEdit) edits.push({ field: 'note', oldValue: oldNote, newValue: newNote })

    const out = await prisma.$transaction(async tx => {
      const updated = await tx.fsPointReading.update({
        where: { id: reading.id },
        data: { ...(valueChanged ? { value: newValue } : {}), ...(washChanged ? { washTemp: newWash } : {}), ...(noteChanged ? { note: newNote } : {}) },
        select: { id: true, value: true, washTemp: true, note: true },
      })
      for (const e of edits) await tx.fsPointReadingEdit.create({ data: { readingId: reading.id, ...e, reason, ...who } })
      const all = await tx.fsPointReadingEdit.findMany({ where: { readingId: reading.id }, orderBy: { editedAt: 'asc' } })
      return { updated, all }
    })

    return NextResponse.json({
      id: out.updated.id, value: Number(out.updated.value), washTemp: out.updated.washTemp == null ? null : Number(out.updated.washTemp),
      note: out.updated.note, edits: out.all.map(editOut),
    })
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/point-readings PATCH]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

// ── DELETE /api/food-safety/point-readings/[id] ───────────────────────────────
// Void a wrong reading. LEAD+. Body: { reason } (3 to 200 characters).
// The row is NEVER removed: it is stamped who, when and why, and stops counting
// as a check done. Voiding an already-voided reading changes nothing.
export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireSession('LEAD')
    const body = (await req.json().catch(() => null)) as { reason?: unknown } | null
    const r = cleanReason(body?.reason)
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 })

    const reading = await prisma.fsPointReading.findUnique({ where: { id: params.id }, select: { id: true, voidedAt: true } })
    if (!reading) return NextResponse.json({ error: 'That reading no longer exists' }, { status: 404 })
    if (reading.voidedAt) return NextResponse.json({ ok: true, alreadyVoided: true })

    await prisma.fsPointReading.update({
      where: { id: reading.id },
      data: { voidedAt: new Date(), voidedById: user.id, voidedByName: user.name || user.email || 'Unknown', voidReason: r.reason },
    })
    return NextResponse.json({ ok: true })
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/point-readings DELETE]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
