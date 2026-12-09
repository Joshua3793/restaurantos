import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import type { Prisma } from '@prisma/client'
import { requireSession, AuthError } from '@/lib/auth'
import { cleanReason } from '@/lib/food-safety/honest'
import { cleanTemp, NOTE_MAX } from '@/lib/food-safety/cooling'
import { serializeReading, stateOf } from '@/lib/food-safety/cooling-server'

export const dynamic = 'force-dynamic'

/**
 * After a change to an OPEN batch's readings, a +6 h reading that now passes
 * closes it DONE. A closed batch keeps its status: it records what the cooks did.
 */
async function settle(tx: Prisma.TransactionClient, batchId: string) {
  const b = await tx.coolingBatch.findUnique({ where: { id: batchId }, include: { readings: true } })
  if (b && b.status === 'COOLING' && stateOf(b).phase === 'DONE') {
    await tx.coolingBatch.updateMany({ where: { id: b.id, status: 'COOLING' }, data: { status: 'DONE', closedAt: new Date() } })
  }
}

// ── PATCH /api/food-safety/cooling/readings/[id] ──────────────────────────────
// Change a reading without losing what it was. Body: { temp?, note?, reason? }.
//   temp — MANAGER+, always with a reason; the old number is kept in an edit row.
//          The START reading's temperature is copied onto the batch too.
//   note — anyone signed in may add the FIRST one (no reason, no edit row).
//          Replacing or clearing one needs a reason.
// A voided reading cannot be edited (409). An unchanged value is 400.
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const body = (await req.json().catch(() => null)) as { temp?: unknown; note?: unknown; reason?: unknown } | null
    const wantsTemp = body?.temp !== undefined
    const wantsNote = body != null && 'note' in body
    const user = await requireSession(wantsTemp ? 'MANAGER' : undefined)

    const reading = await prisma.coolingReading.findUnique({ where: { id: params.id } })
    if (!reading) return NextResponse.json({ error: 'That reading no longer exists' }, { status: 404 })
    if (reading.voidedAt) return NextResponse.json({ error: 'This reading was voided' }, { status: 409 })

    const oldTemp = Number(reading.temp)
    let newTemp = oldTemp
    if (wantsTemp) {
      const t = cleanTemp(body!.temp)
      if (t == null) return NextResponse.json({ error: 'That temperature is not believable' }, { status: 400 })
      newTemp = t
    }
    const oldNote = reading.note && reading.note.trim() ? reading.note : null
    const newNote = wantsNote ? (typeof body!.note === 'string' && body!.note.trim() ? body!.note.trim().slice(0, NOTE_MAX) : null) : oldNote
    const tempChanged = newTemp !== oldTemp
    const noteChanged = newNote !== oldNote
    if (!tempChanged && !noteChanged) return NextResponse.json({ error: 'Nothing changed' }, { status: 400 })

    const noteIsEdit = noteChanged && oldNote !== null
    let reason = ''
    if (tempChanged || noteIsEdit) {
      const r = cleanReason(body?.reason)
      if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 })
      reason = r.reason
    }
    const who = { editedById: user.id, editedByName: user.name || user.email || 'Unknown' }

    const out = await prisma.$transaction(async tx => {
      await tx.coolingReading.update({
        where: { id: reading.id },
        data: { ...(tempChanged ? { temp: newTemp } : {}), ...(noteChanged ? { note: newNote } : {}) },
      })
      if (tempChanged) {
        await tx.coolingReadingEdit.create({ data: { readingId: reading.id, field: 'temp', oldValue: String(oldTemp), newValue: String(newTemp), reason, ...who } })
        if (reading.stage === 'START') await tx.coolingBatch.update({ where: { id: reading.batchId }, data: { startTemp: newTemp } })
      }
      if (noteIsEdit) await tx.coolingReadingEdit.create({ data: { readingId: reading.id, field: 'note', oldValue: oldNote, newValue: newNote, reason, ...who } })
      await settle(tx, reading.batchId)
      return tx.coolingReading.findUniqueOrThrow({ where: { id: reading.id }, include: { edits: { orderBy: { editedAt: 'asc' } } } })
    })
    return NextResponse.json(serializeReading(out))
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/cooling/readings PATCH]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

// ── DELETE /api/food-safety/cooling/readings/[id] ─────────────────────────────
// Void a wrong reading. LEAD+. Body: { reason } (3 to 200 characters).
// The row is NEVER removed: it is stamped who, when and why, and stops
// counting. On an open batch the check it answered opens again. A START
// reading cannot be voided: it is the batch itself (edit it instead).
export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireSession('LEAD')
    const body = (await req.json().catch(() => null)) as { reason?: unknown } | null
    const r = cleanReason(body?.reason)
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 })

    const reading = await prisma.coolingReading.findUnique({ where: { id: params.id }, select: { id: true, stage: true, batchId: true, voidedAt: true } })
    if (!reading) return NextResponse.json({ error: 'That reading no longer exists' }, { status: 404 })
    if (reading.voidedAt) return NextResponse.json({ ok: true, alreadyVoided: true })
    if (reading.stage === 'START') return NextResponse.json({ error: 'The start reading is the batch itself. Change its temperature instead.' }, { status: 409 })

    await prisma.$transaction(async tx => {
      await tx.coolingReading.update({
        where: { id: reading.id },
        data: { voidedAt: new Date(), voidedById: user.id, voidedByName: user.name || user.email || 'Unknown', voidReason: r.reason },
      })
      await settle(tx, reading.batchId)
    })
    return NextResponse.json({ ok: true })
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/cooling/readings DELETE]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
