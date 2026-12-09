import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { resolveLocationRcIds } from '@/lib/rc-scope'
import { pacificDate, pacificHHMM } from '@/lib/checklists/rules'
import { classifyEntry } from '@/lib/food-safety/honest'
import { cleanMeterCheck, METER_TOLERANCE } from '@/lib/food-safety/ph'
import { CLIENT_ID, rcScope, serializeMeter, takenMoment, TOO_OLD } from '@/lib/food-safety/ph-server'

export const dynamic = 'force-dynamic'

// ── GET /api/food-safety/ph/meter?rcId=&locationId= ───────────────────────────
// The last 12 meter calibrations, newest first (voided ones marked).
export async function GET(req: NextRequest) {
  try {
    const user = await requireSession()
    const sp = new URL(req.url).searchParams
    const locationId = sp.get('locationId')
    const rcId = sp.get('rcId')
    const rcIds = locationId ? await resolveLocationRcIds(user, locationId) : rcId ? [rcId] : null
    const rows = await prisma.phMeterCheck.findMany({ where: rcScope(rcIds), orderBy: { readAt: 'desc' }, take: 12 })
    return NextResponse.json(rows.map(serializeMeter))
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/ph/meter GET]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

// ── POST /api/food-safety/ph/meter ────────────────────────────────────────────
// Log the weekly calibration. Any signed-in cook. Body:
//   { buffer4, buffer7, note?, revenueCenterId?, takenAt?, clientId? }
// Off by more than 0.1 needs a note saying what was done. Same time rules as a reading.
export async function POST(req: NextRequest) {
  try {
    const user = await requireSession()
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
    const id = typeof body?.clientId === 'string' && CLIENT_ID.test(body.clientId) ? body.clientId : null
    if (id) {
      const prev = await prisma.phMeterCheck.findUnique({ where: { id } })
      if (prev) return NextResponse.json(serializeMeter(prev), { status: 201 })
    }
    const c = cleanMeterCheck(body)
    if (!c.ok) return NextResponse.json({ error: c.error }, { status: 400 })
    const now = new Date()
    const t = takenMoment(body?.takenAt, now)
    if (t.tooOld) return NextResponse.json(TOO_OLD, { status: 422 })
    let revenueCenterId = typeof body?.revenueCenterId === 'string' && body.revenueCenterId ? body.revenueCenterId : null
    if (revenueCenterId) {
      const rc = await prisma.revenueCenter.findUnique({ where: { id: revenueCenterId }, select: { id: true } })
      if (!rc) revenueCenterId = null
    }
    const { sentLate } = classifyEntry({ slotDueMs: null, takenMs: t.taken.getTime(), receivedMs: now.getTime() })
    const row = await prisma.phMeterCheck.create({
      data: {
        ...(id ? { id } : {}),
        revenueCenterId, buffer4: c.data.buffer4, buffer7: c.data.buffer7, tolerance: METER_TOLERANCE, note: c.data.note,
        readAt: t.taken, logDate: pacificDate(t.taken), time: pacificHHMM(t.taken),
        recordedById: user.id, recordedBy: user.name || user.email || null, takenAt: t.stored, sentLate,
      },
    })
    return NextResponse.json(serializeMeter(row), { status: 201 })
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/ph/meter POST]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
