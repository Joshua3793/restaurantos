import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession } from '@/lib/auth'
import { assertRcWritable } from '@/lib/rc-scope'
import { caught, fail, notFound, readBody } from '@/lib/checklists/edit-server'

export const dynamic = 'force-dynamic'

/** POST { stationId, kind: 'group' | 'item', ids } — the new order; every id must belong to the station. */
export async function POST(req: NextRequest) {
  try {
    const user = await requireSession('MANAGER')
    const b = await readBody(req)
    const stationId = typeof b.stationId === 'string' ? b.stationId : ''
    const kind = b.kind
    const ids = Array.isArray(b.ids) ? b.ids.filter((x): x is string => typeof x === 'string') : []
    if (kind !== 'group' && kind !== 'item') return fail(400, 'kind must be group or item')
    if (!ids.length || ids.length > 200) return fail(400, 'ids required')
    const station = stationId
      ? await prisma.checklistStation.findFirst({ where: { id: stationId }, select: { id: true, revenueCenterId: true } })
      : null
    if (!station) return notFound()
    await assertRcWritable(user, station.revenueCenterId)
    const owned = kind === 'group'
      ? await prisma.lineGroup.count({ where: { id: { in: ids }, stationId } })
      : await prisma.lineItem.count({ where: { id: { in: ids }, group: { stationId } } })
    if (owned !== new Set(ids).size) return fail(400, 'Unknown id')
    await prisma.$transaction(ids.map((id, i) => kind === 'group'
      ? prisma.lineGroup.update({ where: { id }, data: { sortOrder: i } })
      : prisma.lineItem.update({ where: { id }, data: { sortOrder: i } })))
    return NextResponse.json({ ok: true })
  } catch (e) {
    return caught(e, 'POST /api/line-checks/reorder')
  }
}
