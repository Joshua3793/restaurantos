import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { atLeast } from '@/lib/roles'
import { resolveLocationRcIds } from '@/lib/rc-scope'
import { pacificDate, pacificHHMM } from '@/lib/checklists/rules'
import { parseCheckTimes } from '@/lib/alarms/rules'
import { chemicalOf, cleanReading, machineOf, pointLimit, type PointLike } from '@/lib/food-safety/points'
import { pointEntryFlags } from '@/lib/food-safety/point-stamp'
import { pointScope } from '@/lib/food-safety/points-server'

export const dynamic = 'force-dynamic'

const num = (v: unknown) => (v == null ? null : Number(v))

// ── GET /api/food-safety/point-readings?rcId=&locationId=&from=&to=&kind=&pointId=&includeVoided= ──
// Flat reading list (newest day first) for History and the Excel export. Each
// reading carries the limit it was judged against when saved, its honesty
// flags and its edit trail. Voided readings only for MANAGER+ asking for them.
export async function GET(req: NextRequest) {
  try {
    const user = await requireSession()
    const { searchParams } = new URL(req.url)
    const rcId = searchParams.get('rcId')
    const from = searchParams.get('from')
    const to = searchParams.get('to')
    const kind = searchParams.get('kind')
    const pointId = searchParams.get('pointId')
    const locationId = searchParams.get('locationId')
    const includeVoided = searchParams.get('includeVoided') === 'true' && atLeast(user.role, 'MANAGER')
    const locRcIds = locationId ? await resolveLocationRcIds(user, locationId) : null

    const readings = await prisma.fsPointReading.findMany({
      where: {
        ...(includeVoided ? {} : { voidedAt: null }),
        ...(pointId ? { pointId } : {}),
        ...(from || to ? { logDate: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
        point: {
          ...(kind === 'DISHWASHER' || kind === 'SANITIZER' || kind === 'CALIBRATION' ? { kind } : {}),
          ...pointScope(locRcIds ?? (rcId ? [rcId] : null)),
        },
      },
      orderBy: [{ logDate: 'desc' }, { time: 'asc' }],
      include: {
        point: { select: { id: true, name: true, kind: true, chemical: true } },
        edits: { orderBy: { editedAt: 'asc' } },
      },
    })

    return NextResponse.json(readings.map(r => ({
      id: r.id, pointId: r.pointId, logDate: r.logDate, time: r.time,
      value: Number(r.value), washTemp: num(r.washTemp), newMix: r.newMix,
      unit: r.unit, limitMin: num(r.limitMin), limitMax: num(r.limitMax), machine: r.machine,
      recordedBy: r.recordedBy, note: r.note, slotAt: r.slotAt, late: r.late, sentLate: r.sentLate,
      voidedAt: r.voidedAt, voidedByName: r.voidedByName, voidReason: r.voidReason,
      edits: r.edits.map(e => ({ field: e.field, oldValue: e.oldValue, newValue: e.newValue, reason: e.reason, editedByName: e.editedByName, editedAt: e.editedAt })),
      point: { id: r.point.id, name: r.point.name, kind: r.point.kind, chemical: chemicalOf(r.point) },
    })))
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/point-readings GET]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

// ── POST /api/food-safety/point-readings ──────────────────────────────────────
// Log a check. Any signed-in cook. Body:
//   { pointId, value, washTemp?, newMix?, note?, takenAt?, clientId? }
// `value` is the judged number (final rinse °C / rinse ppm / strip ppm / ice
// water °C); a dishwasher also needs `washTemp`. `note` is what the cook did
// about a reading that was off (≤ 200 chars).
//
// THE SERVER SETS THE TIME. No typed time or date is accepted. `takenAt` (ISO)
// is when a phone with no signal took the reading: believed only within the
// last 24 h and not in the future. Older is refused (422 TOO_OLD); a future one
// is stamped now. `clientId` makes the save safe to replay.
//
// The server also stamps `slotAt` / `late` / `sentLate` (same rule as a
// temperature reading) and a copy of the limit the reading is judged against,
// so a later change of machine type or target never re-judges it.
const TAKEN_WINDOW_MS = 24 * 60 * 60 * 1000
const FUTURE_SLACK_MS = 5 * 60 * 1000
const CLIENT_ID = /^[A-Za-z0-9_-]{8,64}$/
const NOTE_MAX = 200

export async function POST(req: NextRequest) {
  try {
    const user = await requireSession()
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
    if (!body?.pointId) return NextResponse.json({ error: 'pointId is required' }, { status: 400 })

    const point = await prisma.fsPoint.findUnique({ where: { id: String(body.pointId) } })
    if (!point) return NextResponse.json({ error: 'That check point no longer exists' }, { status: 404 })
    if (!point.isActive) return NextResponse.json({ error: 'That check point is switched off' }, { status: 409 })
    const like: PointLike = { kind: point.kind, chemical: point.chemical, targetMin: num(point.targetMin), targetMax: num(point.targetMax), config: point.config }
    if (point.kind === 'DISHWASHER' && !machineOf(like)) {
      return NextResponse.json({ error: 'A manager must pick the machine type first' }, { status: 409 })
    }
    const c = cleanReading(like, body)
    if (!c.ok) return NextResponse.json({ error: c.error }, { status: 400 })

    const now = new Date()
    let taken = now
    let takenAtStored: Date | null = null
    if (body.takenAt !== undefined && body.takenAt !== null) {
      const at = new Date(String(body.takenAt))
      const ms = at.getTime()
      if (!Number.isNaN(ms) && ms < now.getTime() - TAKEN_WINDOW_MS) {
        return NextResponse.json({ error: 'Too old to send — this reading was taken more than a day ago', code: 'TOO_OLD' }, { status: 422 })
      }
      if (!Number.isNaN(ms) && ms <= now.getTime() + FUTURE_SLACK_MS) { taken = at; takenAtStored = at }
    }
    const logDate = pacificDate(taken)
    const limit = pointLimit(like)
    const flags = await pointEntryFlags(prisma, {
      point: { id: point.id, name: point.name, checkTimes: parseCheckTimes(point.checkTimes) ?? [], min: limit.min, max: limit.max },
      logDate, takenMs: taken.getTime(), receivedMs: now.getTime(), newMix: c.data.newMix,
    })

    const data = {
      pointId: point.id,
      logDate,
      time: pacificHHMM(taken),
      ...c.data,
      unit: limit.unit,
      limitMin: limit.min,
      limitMax: limit.max,
      machine: machineOf(like),
      recordedBy: user.name || user.email || null,
      note: typeof body.note === 'string' && body.note.trim() ? body.note.trim().slice(0, NOTE_MAX) : null,
      takenAt: takenAtStored,
      ...flags,
    }
    const id = typeof body.clientId === 'string' && CLIENT_ID.test(body.clientId) ? body.clientId : null
    // A replay of a save that already landed returns the row it made, unchanged.
    const r = id
      ? await prisma.fsPointReading.upsert({ where: { id }, create: { id, ...data }, update: {} })
      : await prisma.fsPointReading.create({ data })

    return NextResponse.json(
      {
        id: r.id, pointId: r.pointId, logDate: r.logDate, time: r.time, value: Number(r.value), washTemp: num(r.washTemp), newMix: r.newMix,
        note: r.note, slotAt: r.slotAt, late: r.late, sentLate: r.sentLate,
      },
      { status: 201 },
    )
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/point-readings POST]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
