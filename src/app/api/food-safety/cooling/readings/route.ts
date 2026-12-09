import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { pacificDate, pacificHHMM } from '@/lib/checklists/rules'
import { CHECKS, cleanCoolingReading, meetsTarget, readingFlags } from '@/lib/food-safety/cooling'
import { serializeReading, stateOf } from '@/lib/food-safety/cooling-server'

export const dynamic = 'force-dynamic'

const TAKEN_WINDOW_MS = 24 * 60 * 60 * 1000
const FUTURE_SLACK_MS = 5 * 60 * 1000
const CLIENT_ID = /^[A-Za-z0-9_-]{8,64}$/

// ── POST /api/food-safety/cooling/readings ────────────────────────────────────
// Log a batch's +2 h or +6 h check. Any signed-in cook. Body:
//   { batchId, stage: 'PLUS_2H' | 'PLUS_6H', temp, note?, takenAt?, clientId? }
// Only the batch's next open check is taken; a batch that missed its target
// takes nothing until a person reheats or discards it.
//
// THE SERVER SETS THE TIME. `takenAt` (ISO) is when a phone with no signal took
// the reading: believed only within the last 24 h, not in the future, and not
// before the batch started. Older is refused (422 TOO_OLD). `clientId` makes
// the save safe to replay. Late / sent late are stamped by the same rule as
// every other reading (classifyEntry), with the check's due time as its slot.
// A +6 h reading at 4 °C or colder closes the batch DONE in the same write.
export async function POST(req: NextRequest) {
  try {
    const user = await requireSession()
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
    if (!body?.batchId) return NextResponse.json({ error: 'batchId is required' }, { status: 400 })

    const id = typeof body.clientId === 'string' && CLIENT_ID.test(body.clientId) ? body.clientId : null
    // A replay of a save that already landed returns the row it made, unchanged.
    if (id) {
      const prev = await prisma.coolingReading.findUnique({ where: { id }, include: { edits: true } })
      if (prev) return NextResponse.json(serializeReading(prev), { status: 201 })
    }

    const batch = await prisma.coolingBatch.findUnique({ where: { id: String(body.batchId) }, include: { readings: true } })
    if (!batch) return NextResponse.json({ error: 'That cooling log no longer exists' }, { status: 404 })
    const c = cleanCoolingReading(body, stateOf(batch))
    if (!c.ok) return NextResponse.json({ error: c.error }, { status: 409 })

    const now = new Date()
    let taken = now
    let takenAtStored: Date | null = null
    if (body.takenAt !== undefined && body.takenAt !== null) {
      const ms = new Date(String(body.takenAt)).getTime()
      if (!Number.isNaN(ms) && ms < now.getTime() - TAKEN_WINDOW_MS) {
        return NextResponse.json({ error: 'Too old to send — this reading was taken more than a day ago', code: 'TOO_OLD' }, { status: 422 })
      }
      if (!Number.isNaN(ms) && ms <= now.getTime() + FUTURE_SLACK_MS && ms >= batch.startedAt.getTime()) {
        taken = new Date(ms)
        takenAtStored = taken
      }
    }
    const flags = readingFlags({ stage: c.data.stage, startedAtMs: batch.startedAt.getTime(), takenMs: taken.getTime(), receivedMs: now.getTime() })
    const closesDone = c.data.stage === 'PLUS_6H' && meetsTarget('PLUS_6H', c.data.temp)

    const r = await prisma.$transaction(async tx => {
      const row = await tx.coolingReading.create({
        data: {
          ...(id ? { id } : {}),
          batchId: batch.id, stage: c.data.stage, temp: c.data.temp, limitMax: CHECKS[c.data.stage].max,
          readAt: taken, logDate: pacificDate(taken), time: pacificHHMM(taken),
          recordedById: user.id, recordedBy: user.name || user.email || null, note: c.data.note,
          takenAt: takenAtStored, ...flags,
        },
        include: { edits: true },
      })
      if (closesDone) {
        await tx.coolingBatch.updateMany({ where: { id: batch.id, status: 'COOLING' }, data: { status: 'DONE', closedAt: now } })
      }
      return row
    })
    return NextResponse.json(serializeReading(r), { status: 201 })
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/cooling/readings POST]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
