import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { resolveLocationRcIds } from '@/lib/rc-scope'

export const dynamic = 'force-dynamic'

// ── GET /api/food-safety/cooling/recipes?rcId=&locationId= ────────────────────
// The prep recipes a cook can pick when starting a cooling log by hand: names
// only (no costing), flagged "Cools after cooking" first. Shared recipes always.
export async function GET(req: NextRequest) {
  try {
    const user = await requireSession()
    const sp = new URL(req.url).searchParams
    const locationId = sp.get('locationId')
    const rcId = sp.get('rcId')
    const rcIds = locationId ? await resolveLocationRcIds(user, locationId) : rcId ? [rcId] : null
    const rows = await prisma.recipe.findMany({
      where: {
        type: 'PREP', isActive: true,
        ...(rcIds ? { OR: [{ revenueCenterId: { in: rcIds } }, { revenueCenterId: null }] } : {}),
      },
      select: { id: true, name: true, coolsAfterCooking: true },
      orderBy: [{ coolsAfterCooking: 'desc' }, { name: 'asc' }],
      take: 1000,
    })
    return NextResponse.json(rows)
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/cooling/recipes GET]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
