import { NextRequest, NextResponse } from 'next/server'
import { requireSession, AuthError } from '@/lib/auth'
import { isRcInScope } from '@/lib/rc-scope'
import { loadMyAlarms } from '@/lib/alarms/server'

export const dynamic = 'force-dynamic'

// GET /api/alarms?rcId= — today's temp-check and checklist alarms for the
// signed-in cook in that kitchen (src/lib/alarms). Polled by the app shell.
export async function GET(req: NextRequest) {
  try {
    const user = await requireSession()
    const rcId = req.nextUrl.searchParams.get('rcId')
    if (!rcId) return NextResponse.json({ alarms: [] })
    if (!(await isRcInScope(user, rcId))) {
      return NextResponse.json({ error: 'Revenue center is outside your access.' }, { status: 403 })
    }
    const alarms = await loadMyAlarms(user, rcId)
    return NextResponse.json({ alarms }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[alarms GET]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
