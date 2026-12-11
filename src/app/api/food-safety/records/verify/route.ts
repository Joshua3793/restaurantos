import { NextRequest, NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { assertRcWritable } from '@/lib/rc-scope'
import { pacificDate } from '@/lib/checklists/rules'
import { addDays } from '@/lib/food-safety/points'
import { beforeStart, isLogKey, isYmd, logTitle, RECORDS_START, startLine, weekStartOf } from '@/lib/food-safety/records'

export const dynamic = 'force-dynamic'

// ── POST /api/food-safety/records/verify ─────────────────────────────────────
// A manager signs one log for one week (Monday–Sunday) as reviewed, for one
// kitchen. Body: { revenueCenterId, weekStart, log, note? }. MANAGER+.
// Only a week that has ended; once per week, log and kitchen (409 when
// signed). The server sets who and when. Never changed, never deleted.
export async function POST(req: NextRequest) {
  try {
    const user = await requireSession('MANAGER')
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
    const rcId = typeof body?.revenueCenterId === 'string' ? body.revenueCenterId : ''
    if (!rcId) return NextResponse.json({ error: 'Pick one kitchen first' }, { status: 400 })
    if (!isYmd(body?.weekStart) || weekStartOf(body.weekStart) !== body.weekStart) return NextResponse.json({ error: 'Pick a week' }, { status: 400 })
    if (!isLogKey(body?.log)) return NextResponse.json({ error: 'Pick a log' }, { status: 400 })
    const weekStart = body.weekStart
    const log = body.log
    const today = pacificDate(new Date())
    if (addDays(weekStart, 6) >= today) return NextResponse.json({ error: 'That week has not ended yet' }, { status: 400 })
    if (beforeStart(addDays(weekStart, 6))) return NextResponse.json({ error: startLine(RECORDS_START!) }, { status: 400 })
    const note = typeof body?.note === 'string' && body.note.trim() ? body.note.trim().slice(0, 200) : null
    await assertRcWritable(user, rcId)

    try {
      const v = await prisma.fsWeekVerification.create({
        data: { weekStart, log, revenueCenterId: rcId, verifiedById: user.id, verifiedByName: user.name || user.email || 'Unknown', note },
      })
      return NextResponse.json({ weekStart: v.weekStart, log: v.log, verifiedByName: v.verifiedByName, verifiedAt: v.verifiedAt.toISOString() })
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        return NextResponse.json({ error: `${logTitle(log)} is already reviewed for that week`, code: 'SIGNED' }, { status: 409 })
      }
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2021') {
        return NextResponse.json({ error: 'Weekly review is not switched on yet', code: 'NOT_READY' }, { status: 503 })
      }
      throw e
    }
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/records/verify POST]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
