import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { resolveLocationRcIds } from '@/lib/rc-scope'

export const dynamic = 'force-dynamic'

// ── GET /api/food-safety/ph/recipes?rcId=&locationId= ─────────────────────────
// Prep recipes a cook can pick for a new pH batch: names and their own target
// pH only (no costing). Recipes that set a target come first.
export async function GET(req: NextRequest) {
  try {
    const user = await requireSession()
    const sp = new URL(req.url).searchParams
    const locationId = sp.get('locationId')
    const rcId = sp.get('rcId')
    const rcIds = locationId ? await resolveLocationRcIds(user, locationId) : rcId ? [rcId] : null
    const rows = await prisma.recipe.findMany({
      where: { type: 'PREP', isActive: true, ...(rcIds ? { OR: [{ revenueCenterId: { in: rcIds } }, { revenueCenterId: null }] } : {}) },
      select: { id: true, name: true, targetPh: true },
      orderBy: { name: 'asc' },
      take: 1000,
    })
    const list = rows.map(r => ({ id: r.id, name: r.name, targetPh: r.targetPh == null ? null : Number(r.targetPh) }))
    list.sort((a, b) => Number(b.targetPh != null) - Number(a.targetPh != null))
    return NextResponse.json(list)
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/ph/recipes GET]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
