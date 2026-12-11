import { NextRequest, NextResponse } from 'next/server'
import { requireSession, AuthError } from '@/lib/auth'
import { resolveLocationRcIds } from '@/lib/rc-scope'
import { pacificDate } from '@/lib/checklists/rules'
import { isDayKey } from '@/lib/food-safety/day'
import { loadDay, loadSignoff } from '@/lib/food-safety/day-server'
import { beforeStart, RECORDS_START, startLine } from '@/lib/food-safety/records'
import { loadExplained, loadReceiving } from '@/lib/food-safety/ties-server'

export const dynamic = 'force-dynamic'

// ── GET /api/food-safety/day?date=YYYY-MM-DD&rcId=&locationId= ──────────────
// One restaurant day of every food-safety log (units, points, cooling batches,
// with that day's readings, voided ones included), raw: the page builds the
// view with src/lib/food-safety/day.ts so its tags turn on time. With a
// kitchen (rcId), also that day's sign-off. No date = today.
export async function GET(req: NextRequest) {
  try {
    const user = await requireSession()
    const sp = new URL(req.url).searchParams
    const today = pacificDate(new Date())
    const date = sp.get('date') || today
    if (!isDayKey(date)) return NextResponse.json({ error: 'Pick a day' }, { status: 400 })
    if (date > today) return NextResponse.json({ error: 'That day has not started yet' }, { status: 400 })
    // Records start on one day (src/lib/food-safety/genuine.ts); nothing before it is shown.
    if (beforeStart(date)) return NextResponse.json({ error: startLine(RECORDS_START!), code: 'BEFORE_START' }, { status: 400 })
    const rcId = sp.get('rcId')
    const locationId = sp.get('locationId')
    const rcIds = locationId ? await resolveLocationRcIds(user, locationId) : rcId ? [rcId] : null
    const [day, signoff, explained, receiving] = await Promise.all([
      loadDay(rcIds, date, today),
      rcId ? loadSignoff(date, rcId) : Promise.resolve(null),
      // Stage 10: explanations of missed checks and the day's receiving answers ride on the day.
      rcIds ? loadExplained(date, rcIds) : Promise.resolve([]),
      loadReceiving(date, rcIds),
    ])
    return NextResponse.json({ ...day, explained, receiving, revenueCenterId: rcId, signoff }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/day GET]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
