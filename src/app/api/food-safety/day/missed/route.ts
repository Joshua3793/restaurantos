import { NextRequest, NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { assertRcWritable } from '@/lib/rc-scope'
import { pacificDate } from '@/lib/checklists/rules'
import { isDayKey } from '@/lib/food-safety/day'
import { cleanReason } from '@/lib/food-safety/honest'
import { canExplain } from '@/lib/food-safety/ties'
import { loadKitchenDay } from '@/lib/food-safety/ties-server'

export const dynamic = 'force-dynamic'

// ── POST /api/food-safety/day/missed ─────────────────────────────────────────
// Stage 10: a manager explains a check that was due and never recorded.
// Body: { date, revenueCenterId, key, reason }. MANAGER+ (spec open decision 4).
//  - It NEVER answers the check: the slot stays "Not recorded" on the day
//    sheet, the PDF and History, with these words beside it.
//  - Only a check whose time has come with no reading, once (409 when already
//    explained). The server sets who and when; never edited or deleted.
export async function POST(req: NextRequest) {
  try {
    const user = await requireSession('MANAGER')
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
    const date = typeof body?.date === 'string' ? body.date : ''
    const rcId = typeof body?.revenueCenterId === 'string' ? body.revenueCenterId : ''
    const key = typeof body?.key === 'string' ? body.key : ''
    if (!isDayKey(date) || date > pacificDate(new Date())) return NextResponse.json({ error: 'Pick a day' }, { status: 400 })
    if (!rcId) return NextResponse.json({ error: 'Pick a kitchen' }, { status: 400 })
    const r = cleanReason(body?.reason)
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 })
    await assertRcWritable(user, rcId)

    const k = await loadKitchenDay(rcId, date)
    const can = canExplain(k.checks, k.day.explained ?? [], key)
    if (!can.ok) return NextResponse.json({ error: can.error }, { status: 409 })

    try {
      const row = await prisma.fsMissedCheck.create({
        data: { date, revenueCenterId: rcId, checkKey: key, label: can.check.label, reason: r.reason, byId: user.id, byName: user.name || user.email || 'Unknown' },
      })
      return NextResponse.json({ key: row.checkKey, reason: row.reason, byName: row.byName, at: row.createdAt.toISOString() }, { status: 201 })
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        return NextResponse.json({ error: 'That check is already explained' }, { status: 409 })
      }
      throw e
    }
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/day/missed POST]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
