import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { pacificDate, pacificHHMM } from '@/lib/checklists/rules'
import { classifyEntry } from '@/lib/food-safety/honest'
import { cleanPhReading, cleanPhValue, nextVerdict, type CheckPlan } from '@/lib/food-safety/ph'
import { cleanStepKey } from '@/lib/food-safety/ph-prep'
import { CLIENT_ID, READING_INCLUDE, serializeReading, takenMoment, TOO_OLD } from '@/lib/food-safety/ph-server'

export const dynamic = 'force-dynamic'

// ── POST /api/food-safety/ph/readings ─────────────────────────────────────────
// Log a batch's pH. Any signed-in cook. Body:
//   { batchId, ph, tool: 'METER' | 'STRIPS', action?, note?, takenAt?, clientId?, stepKey? }
// `stepKey` is the recipe "Test pH" step a prep job's reading answers; kept only
// on a batch the prep To Do opened (prepLogId), else dropped.
// THE SERVER SETS THE TIME. `takenAt` (ISO) is when a phone with no signal took
// it: believed within the last 24 h, never in the future, never before the batch
// was entered; older is refused (422 TOO_OLD). `clientId` makes a replay safe.
// The server judges the reading against the batch's live readings: off target
// (above target after the batch had reached it) without Hold / Re-acidify /
// Discard is refused (409). Discard finishes the batch in the same write.
// A pH check has a day, not a clock time, so it is never a "Late entry";
// "Sent late" is stamped by the one shared rule (classifyEntry).
export async function POST(req: NextRequest) {
  try {
    const user = await requireSession()
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
    if (!body?.batchId) return NextResponse.json({ error: 'batchId is required' }, { status: 400 })

    const id = typeof body.clientId === 'string' && CLIENT_ID.test(body.clientId) ? body.clientId : null
    if (id) {
      const prev = await prisma.phReading.findUnique({ where: { id }, include: READING_INCLUDE })
      if (prev) return NextResponse.json(serializeReading(prev), { status: 201 })
    }

    const batch = await prisma.phBatch.findUnique({ where: { id: String(body.batchId) }, include: { readings: true } })
    if (!batch) return NextResponse.json({ error: 'That batch no longer exists' }, { status: 404 })
    if (batch.finishedAt) return NextResponse.json({ error: 'This batch is finished' }, { status: 409 })

    const ph = cleanPhValue(body.ph)
    const target = Number(batch.targetPh)
    const live = batch.readings.map(r => ({ id: r.id, ph: Number(r.ph), targetPh: Number(r.targetPh), logDate: r.logDate, time: r.time, voided: !!r.voidedAt }))
    const verdict = ph == null ? null : nextVerdict({ checkPlan: batch.checkPlan as CheckPlan, targetPh: target }, live, ph)
    const c = cleanPhReading(body, verdict)
    if (!c.ok) return NextResponse.json({ error: c.error, verdict }, { status: verdict === 'OFF_TARGET' ? 409 : 400 })

    const now = new Date()
    const t = takenMoment(body.takenAt, now, batch.createdAt)
    if (t.tooOld) return NextResponse.json(TOO_OLD, { status: 422 })
    const flags = classifyEntry({ slotDueMs: null, takenMs: t.taken.getTime(), receivedMs: now.getTime() })
    const who = user.name || user.email || null
    const stepKey = batch.prepLogId ? cleanStepKey(body.stepKey) : null

    const row = await prisma.$transaction(async tx => {
      const r = await tx.phReading.create({
        data: {
          ...(id ? { id } : {}),
          batchId: batch.id, stepKey, ph: c.data.ph, targetPh: target, tool: c.data.tool, action: c.data.action, note: c.data.note,
          readAt: t.taken, logDate: pacificDate(t.taken), time: pacificHHMM(t.taken),
          recordedById: user.id, recordedBy: who, takenAt: t.stored, ...flags,
        },
        include: READING_INCLUDE,
      })
      if (c.data.action === 'DISCARD') {
        await tx.phBatch.updateMany({
          where: { id: batch.id, finishedAt: null },
          data: { finishedAt: now, finishedReason: 'DISCARDED', finishedById: user.id, finishedByName: who },
        })
      }
      return r
    })
    return NextResponse.json(serializeReading(row), { status: 201 })
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/ph/readings POST]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
