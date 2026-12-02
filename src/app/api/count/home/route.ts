import { NextRequest, NextResponse } from 'next/server'
import { requireSession, AuthError } from '@/lib/auth'
import { isRcInScope } from '@/lib/rc-scope'
import { seesCountMoney } from '@/lib/count-redact'
import { prepDayKey } from '@/lib/prep-day'
import { buildCountHome, redactHome } from '@/lib/count/home-data'

export const dynamic = 'force-dynamic'

// GET /api/count/home?rcId= — the Count home for one revenue center.
export async function GET(req: NextRequest) {
  let user
  try { user = await requireSession() }
  catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
    throw e
  }
  const rcId = new URL(req.url).searchParams.get('rcId')
  if (!rcId) return NextResponse.json({ error: 'rcId is required' }, { status: 400 })
  if (!(await isRcInScope(user, rcId))) return NextResponse.json({ error: 'Not in your scope' }, { status: 403 })

  const home = await buildCountHome(rcId, prepDayKey())
  return NextResponse.json(redactHome(home, seesCountMoney(user.role)), { headers: { 'Cache-Control': 'no-store' } })
}
