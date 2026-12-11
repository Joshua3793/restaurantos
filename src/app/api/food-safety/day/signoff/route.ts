import { NextRequest, NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { assertRcWritable } from '@/lib/rc-scope'
import { pacificDate } from '@/lib/checklists/rules'
import { checkLock, clientIp, recordAttempt } from '@/lib/pin/attempts'
import { PinError } from '@/lib/pin/errors'
import { PIN_FORMAT } from '@/lib/pin/http'
import { cleanSignoff, dayTotals, signBlockers } from '@/lib/food-safety/day'
import { loadDay, loadSignoff, serializeSignoff } from '@/lib/food-safety/day-server'
import { beforeStart, RECORDS_START, startLine } from '@/lib/food-safety/records'

export const dynamic = 'force-dynamic'

const NO_PIN = 'Add your clock-in number to your crew row in People first. You sign with it.'

// ── POST /api/food-safety/day/signoff ─────────────────────────────────────────
// A manager signs one restaurant day's food-safety records for one kitchen.
// Body: { date, revenueCenterId, pin, note?, override? }. MANAGER+.
//  - The PIN is the clock-in number on the manager's own crew row (Cook.userId),
//    checked with the PIN sign-in's lock-out counters. Never stored or logged.
//  - The day is re-built from the database here. While any missed limit has no
//    corrective action it is refused (409 BLOCKED), unless override: true with
//    a 3–200 character note ("Sign anyway, with a note").
//  - Once per day per kitchen (409 when signed). The server sets who and when,
//    and freezes the day's totals in the signature.
export async function POST(req: NextRequest) {
  try {
    const user = await requireSession('MANAGER')
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
    const today = pacificDate(new Date())
    const c = cleanSignoff(body, today)
    if (!c.ok) return NextResponse.json({ error: c.error }, { status: 400 })
    const { date, revenueCenterId, override, note } = c.value
    if (beforeStart(date)) return NextResponse.json({ error: startLine(RECORDS_START!), code: 'BEFORE_START' }, { status: 400 })
    await assertRcWritable(user, revenueCenterId)

    // ── the PIN ──
    const pin = typeof body?.pin === 'string' ? body.pin : ''
    if (!PIN_FORMAT.test(pin)) return NextResponse.json({ error: 'Enter your PIN' }, { status: 400 })
    const ipKey = `ip:${clientIp(req)}`
    await checkLock([ipKey])
    const cook = await prisma.cook.findFirst({ where: { userId: user.id, isActive: true }, select: { id: true, clockId: true, name: true } })
    if (!cook?.clockId) return NextResponse.json({ error: NO_PIN, code: 'NO_PIN' }, { status: 403 })
    const cookKey = `cook:${cook.id}`
    await checkLock([cookKey])
    if (cook.clockId !== pin) {
      await recordAttempt([ipKey, cookKey], false)
      return NextResponse.json({ error: 'That PIN is not yours. Try again.' }, { status: 401 })
    }
    await recordAttempt([ipKey, cookKey], true)

    // ── the day ──
    const already = await loadSignoff(date, revenueCenterId)
    if (already) return NextResponse.json({ error: `Already signed by ${already.signedByName}`, code: 'SIGNED', signoff: already }, { status: 409 })
    const day = await loadDay([revenueCenterId], date, today)
    const blockers = signBlockers(day)
    if (blockers.length > 0 && !override) {
      return NextResponse.json({ error: 'A missed limit has no corrective action yet', code: 'BLOCKED', blockers }, { status: 409 })
    }
    const totals = dayTotals(day)

    try {
      const s = await prisma.fsDaySignoff.create({
        data: {
          date,
          revenueCenterId,
          signedById: user.id,
          signedByName: user.name || cook.name || user.email || 'Unknown',
          note,
          overridden: override && blockers.length > 0,
          snapshot: { totals, blockers: blockers.map(b => b.text) } as unknown as Prisma.InputJsonValue,
        },
      })
      return NextResponse.json(serializeSignoff(s), { status: 201 })
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        return NextResponse.json({ error: 'This day was just signed', code: 'SIGNED' }, { status: 409 })
      }
      throw e
    }
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    if (err instanceof PinError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/day/signoff POST]', err instanceof Error ? err.name : 'error')
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
