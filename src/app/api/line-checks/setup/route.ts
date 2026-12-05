import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession } from '@/lib/auth'
import { isRcInScope } from '@/lib/rc-scope'
import { caught, fail, notFound } from '@/lib/checklists/edit-server'
import { SETUP_ITEM_SELECT } from '@/lib/line-check/setup-server'

export const dynamic = 'force-dynamic'

/** GET ?stationId= — the station's Prep list as the chef builds it: active groups and items, in order. */
export async function GET(req: NextRequest) {
  try {
    const user = await requireSession('MANAGER')
    const stationId = req.nextUrl.searchParams.get('stationId')
    if (!stationId) return fail(400, 'stationId required')
    const station = await prisma.checklistStation.findFirst({ where: { id: stationId, isActive: true }, select: { id: true, revenueCenterId: true } })
    if (!station) return notFound()
    if (!(await isRcInScope(user, station.revenueCenterId))) return fail(403, 'Revenue center is outside your access.')
    const groups = await prisma.lineGroup.findMany({
      where: { stationId, isActive: true },
      orderBy: { sortOrder: 'asc' },
      select: {
        id: true, name: true, sortOrder: true,
        items: { where: { isActive: true }, orderBy: { sortOrder: 'asc' }, select: SETUP_ITEM_SELECT },
      },
    })
    return NextResponse.json({ groups })
  } catch (e) {
    return caught(e, 'GET /api/line-checks/setup', 'Could not load — try again.')
  }
}
