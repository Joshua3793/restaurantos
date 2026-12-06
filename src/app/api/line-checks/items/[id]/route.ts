import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession } from '@/lib/auth'
import { assertRcWritable } from '@/lib/rc-scope'
import { parseName } from '@/lib/checklists/item-input'
import { LINE_NAME_MAX } from '@/lib/line-check/rules'
import { caught, fail, notFound, readBody } from '@/lib/checklists/edit-server'
import { SETUP_ITEM_SELECT, groupWithStation, itemWithStation, optFlag, optText } from '@/lib/line-check/setup-server'

export const dynamic = 'force-dynamic'

/**
 * PATCH { name?, container?, par?, action?, canBackup?, canPrep?, canUrgent?, groupId?,
 * isActive? } — edit an item, switch a priority (Backup, 911) or "Send to Production"
 * (canPrep, recipe items only) on or off for the cook, move it to another group of the
 * same station, or remove it (soft). Open runs keep their copy.
 */
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireSession('MANAGER')
    const it = await itemWithStation(params.id)
    if (!it) return notFound()
    const rcId = it.group.station.revenueCenterId
    await assertRcWritable(user, rcId)
    const b = await readBody(req)
    const data: {
      name?: string; container?: string | null; par?: string | null; action?: string | null
      canBackup?: boolean; canPrep?: boolean; canUrgent?: boolean; groupId?: string; isActive?: boolean
    } = {}
    if (b.name !== undefined) {
      const n = parseName(b.name, 'Give the item a name', LINE_NAME_MAX)
      if (!n.ok) return fail(400, n.error)
      data.name = n.name
    }
    const container = optText(b.container)
    const par = optText(b.par)
    const action = optText(b.action)
    if (container === false || par === false || action === false) return fail(400, 'Keep container, par and action short')
    if (container !== undefined) data.container = container
    if (par !== undefined) data.par = par
    if (action !== undefined) data.action = action
    for (const k of ['canBackup', 'canPrep', 'canUrgent'] as const) {
      const v = optFlag(b[k])
      if (v === null) return fail(400, 'A flag is on or off')
      if (v !== undefined) data[k] = v
    }
    if (data.canPrep && !it.prepItemId) return fail(400, 'Only recipe items can be sent to Production')
    if (b.groupId !== undefined) {
      const g = typeof b.groupId === 'string' ? await groupWithStation(b.groupId) : null
      if (!g || g.stationId !== it.group.stationId) return fail(400, 'Unknown group')
      data.groupId = g.id
    }
    if (b.isActive !== undefined) {
      if (typeof b.isActive !== 'boolean') return fail(400, 'isActive must be true or false')
      data.isActive = b.isActive
    }
    const item = await prisma.lineItem.update({ where: { id: it.id }, data, select: SETUP_ITEM_SELECT })
    return NextResponse.json({ item })
  } catch (e) {
    return caught(e, 'PATCH /api/line-checks/items/[id]')
  }
}
