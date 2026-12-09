import { NextRequest, NextResponse } from 'next/server'
import { requireSession, AuthError } from '@/lib/auth'
import { atLeast } from '@/lib/roles'
import { resolveLocationRcIds } from '@/lib/rc-scope'
import { pacificDate } from '@/lib/checklists/rules'
import { loadPest } from '@/lib/food-safety/pest-server'
import type { PestPageData } from '@/lib/food-safety/pest'

export const dynamic = 'force-dynamic'

// ── GET /api/food-safety/pest?rcId=&locationId=&includeVoided= ────────────────
// Everything the Pest control page shows: the last 8 days' daily checks (with
// their six lines), 30 days of sightings, the last 12 contractor visits, the
// next visit, the pesticides on site and the six lines' names. Voided records
// (and switched-off pesticides) only for MANAGER+ asking for them.
export async function GET(req: NextRequest) {
  try {
    const user = await requireSession()
    const sp = new URL(req.url).searchParams
    const rcId = sp.get('rcId')
    const locationId = sp.get('locationId')
    const manager = atLeast(user.role, 'MANAGER')
    const rcIds = locationId ? await resolveLocationRcIds(user, locationId) : rcId ? [rcId] : null
    const data: PestPageData = await loadPest({
      rcIds,
      today: pacificDate(new Date()),
      includeVoided: manager && sp.get('includeVoided') === 'true',
      includeInactive: manager,
    })
    return NextResponse.json(data)
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/pest GET]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
