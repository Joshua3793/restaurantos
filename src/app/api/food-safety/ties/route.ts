import { NextRequest, NextResponse } from 'next/server'
import { requireSession, AuthError } from '@/lib/auth'
import { isRcInScope } from '@/lib/rc-scope'
import { pacificDate } from '@/lib/checklists/rules'
import { loadKitchenDay } from '@/lib/food-safety/ties-server'
import { fsGate } from '@/lib/food-safety/ties'

export const dynamic = 'force-dynamic'

// ── GET /api/food-safety/ties?rcId= ─────────────────────────────────────────
// Stage 10: one kitchen's checks for today, each with its state (done / due /
// soon / later / missed), and the closing gate. The Pass builds "Opening
// food-safety checks" from `checks` with its own doors time. Reads only.
export async function GET(req: NextRequest) {
  try {
    const user = await requireSession()
    const rcId = new URL(req.url).searchParams.get('rcId')
    if (!rcId) return NextResponse.json({ error: 'Pick a kitchen' }, { status: 400 })
    if (!(await isRcInScope(user, rcId))) return NextResponse.json({ error: 'Not your kitchen' }, { status: 403 })
    const date = pacificDate(new Date())
    const k = await loadKitchenDay(rcId, date)
    return NextResponse.json({ date, checks: k.checks, gate: fsGate(k.day, k.checks) }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/ties GET]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
