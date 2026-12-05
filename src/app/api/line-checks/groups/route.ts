import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession } from '@/lib/auth'
import { assertRcWritable } from '@/lib/rc-scope'
import { parseName } from '@/lib/checklists/item-input'
import { caught, fail, notFound, readBody } from '@/lib/checklists/edit-server'

export const dynamic = 'force-dynamic'

/** POST { stationId, name } — a new group at the end of the station's Prep list. */
export async function POST(req: NextRequest) {
  try {
    const user = await requireSession('MANAGER')
    const b = await readBody(req)
    const stationId = typeof b.stationId === 'string' ? b.stationId : ''
    const station = stationId
      ? await prisma.checklistStation.findFirst({ where: { id: stationId, isActive: true }, select: { id: true, revenueCenterId: true } })
      : null
    if (!station) return notFound()
    await assertRcWritable(user, station.revenueCenterId)
    const n = parseName(b.name, 'Give the group a name')
    if (!n.ok) return fail(400, n.error)
    const max = await prisma.lineGroup.aggregate({ where: { stationId }, _max: { sortOrder: true } })
    const group = await prisma.lineGroup.create({
      data: { stationId, name: n.name, sortOrder: (max._max.sortOrder ?? -1) + 1 },
      select: { id: true, name: true, sortOrder: true },
    })
    return NextResponse.json({ group: { ...group, items: [] } }, { status: 201 })
  } catch (e) {
    return caught(e, 'POST /api/line-checks/groups')
  }
}
