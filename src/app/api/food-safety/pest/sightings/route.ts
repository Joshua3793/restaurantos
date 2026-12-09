import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { pacificDate, pacificHHMM } from '@/lib/checklists/rules'
import { cleanPhotoUrl } from '@/lib/photo-url'
import { cleanSighting } from '@/lib/food-safety/pest'
import { clientIdOf, sightingOut, takenTime, whoOf } from '@/lib/food-safety/pest-server'

export const dynamic = 'force-dynamic'

// ── POST /api/food-safety/pest/sightings ──────────────────────────────────────
// Log a sighting. Anyone signed in, any time.
// Body: { what, where, action?, photoUrl?, revenueCenterId?, takenAt?, clientId? }
// The server sets the time (an offline phone's `takenAt` is believed within
// 24 h). A replay of the same `clientId` returns the sighting it made.
export async function POST(req: NextRequest) {
  try {
    const user = await requireSession()
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
    const c = cleanSighting(body, cleanPhotoUrl)
    if (!c.ok) return NextResponse.json({ error: c.error }, { status: 400 })

    const now = new Date()
    const t = takenTime(body?.takenAt, now)
    if (t.tooOld) return NextResponse.json({ error: 'Too old to send — this sighting was logged more than a day ago', code: 'TOO_OLD' }, { status: 422 })

    let revenueCenterId = typeof body?.revenueCenterId === 'string' && body.revenueCenterId ? body.revenueCenterId : null
    if (revenueCenterId && !(await prisma.revenueCenter.findUnique({ where: { id: revenueCenterId }, select: { id: true } }))) revenueCenterId = null

    const data = {
      ...c.data,
      revenueCenterId,
      logDate: pacificDate(t.taken),
      time: pacificHHMM(t.taken),
      recordedById: user.id,
      recordedBy: whoOf(user),
      takenAt: t.takenAt,
      sentLate: t.sentLate,
    }
    const id = clientIdOf(body?.clientId)
    const s = id
      ? await prisma.pestSighting.upsert({ where: { id }, create: { id, ...data }, update: {} })
      : await prisma.pestSighting.create({ data })
    return NextResponse.json(sightingOut(s), { status: 201 })
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/pest/sightings POST]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
