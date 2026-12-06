import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession } from '@/lib/auth'
import { assertRcWritable } from '@/lib/rc-scope'
import { caught, fail, notFound, readBody } from '@/lib/checklists/edit-server'
import { planTransfer } from '@/lib/line-check/transfer'

export const dynamic = 'force-dynamic'

/**
 * POST { toStationId, itemIds, mode: 'copy' | 'move' } — send Prep list items from one
 * station to another in the same kitchen. Each lands at the end of the group with the same
 * name there (made when missing), with its action, container, par and switches. A station
 * holds an item once: what it already has is skipped and named in `skipped` (a move leaves
 * it where it was). Open runs keep their copy, like every other setup change.
 */
export async function POST(req: NextRequest) {
  try {
    const user = await requireSession('MANAGER')
    const b = await readBody(req)
    const mode = b.mode
    if (mode !== 'copy' && mode !== 'move') return fail(400, 'mode must be copy or move')
    const ids = Array.from(new Set(Array.isArray(b.itemIds) ? b.itemIds.filter((x): x is string => typeof x === 'string' && !!x) : []))
    if (!ids.length || ids.length > 200) return fail(400, 'Pick at least one item')
    const toStationId = typeof b.toStationId === 'string' ? b.toStationId : ''
    const to = toStationId
      ? await prisma.checklistStation.findFirst({ where: { id: toStationId, isActive: true }, select: { id: true, name: true, revenueCenterId: true, isShared: true } })
      : null
    if (!to) return notFound()
    if (to.isShared) return fail(400, 'The whole-kitchen list has no Prep list')

    const items = await prisma.lineItem.findMany({
      where: { id: { in: ids }, isActive: true, group: { isActive: true, station: { isActive: true } } },
      select: {
        id: true, name: true, prepItemId: true, inventoryItemId: true, container: true, par: true, action: true,
        canBackup: true, canPrep: true, canUrgent: true, sortOrder: true,
        group: { select: { name: true, sortOrder: true, stationId: true, station: { select: { revenueCenterId: true } } } },
      },
    })
    if (items.length !== ids.length) return fail(400, 'That item is gone — reload the page')
    const from = items[0].group
    if (items.some(i => i.group.stationId !== from.stationId)) return fail(400, 'Pick items from one station at a time')
    if (from.stationId === to.id) return fail(400, 'It is already on that station')
    // Recipes belong to a kitchen, so a list item never crosses to another one.
    if (from.station.revenueCenterId !== to.revenueCenterId) return fail(400, 'That station is in another kitchen')
    await assertRcWritable(user, to.revenueCenterId)

    const result = await prisma.$transaction(async tx => {
      const target = await tx.lineGroup.findMany({
        where: { stationId: to.id, isActive: true },
        orderBy: { sortOrder: 'asc' },
        select: {
          id: true, name: true, sortOrder: true,
          items: { where: { isActive: true }, select: { name: true, prepItemId: true, inventoryItemId: true, sortOrder: true } },
        },
      })
      const plan = planTransfer(items, target)
      // New groups sort after every group the station ever had, removed ones included.
      const max = await tx.lineGroup.aggregate({ where: { stationId: to.id }, _max: { sortOrder: true } })
      const base = (max._max.sortOrder ?? -1) + 1
      const made: string[] = []
      for (let i = 0; i < plan.newGroups.length; i++) {
        const g = await tx.lineGroup.create({ data: { stationId: to.id, name: plan.newGroups[i].name, sortOrder: base + i }, select: { id: true } })
        made.push(g.id)
      }
      const byId = new Map(items.map(i => [i.id, i]))
      for (const s of plan.steps) {
        const groupId = s.groupId ?? made[s.newGroup as number]
        const src = byId.get(s.itemId)
        if (!src) continue
        if (mode === 'move') {
          await tx.lineItem.update({ where: { id: src.id }, data: { groupId, sortOrder: s.sortOrder } })
        } else {
          await tx.lineItem.create({
            data: {
              groupId, name: src.name, prepItemId: src.prepItemId, inventoryItemId: src.inventoryItemId,
              container: src.container, par: src.par, action: src.action,
              canBackup: src.canBackup, canPrep: src.canPrep, canUrgent: src.canUrgent, sortOrder: s.sortOrder,
            },
          })
        }
      }
      return { done: plan.steps.length, skipped: plan.skipped, newGroups: plan.newGroups.map(g => g.name) }
    }, { timeout: 20000 })
    return NextResponse.json({ ...result, station: to.name })
  } catch (e) {
    return caught(e, 'POST /api/line-checks/transfer')
  }
}
