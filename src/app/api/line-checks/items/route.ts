import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession } from '@/lib/auth'
import { assertRcWritable } from '@/lib/rc-scope'
import { parseName } from '@/lib/checklists/item-input'
import { caught, fail, notFound, readBody } from '@/lib/checklists/edit-server'
import { SETUP_ITEM_SELECT, groupWithStation, optText } from '@/lib/line-check/setup-server'

export const dynamic = 'force-dynamic'

/**
 * POST { groupId, prepItemId? | inventoryItemId? | name, container?, par? } — add an item
 * to the end of a group. A prep item makes it a recipe item (it can go to Production);
 * an inventory item or a bare name is used as is. The name defaults to the picked item's.
 */
export async function POST(req: NextRequest) {
  try {
    const user = await requireSession('MANAGER')
    const b = await readBody(req)
    const prepItemId = typeof b.prepItemId === 'string' && b.prepItemId ? b.prepItemId : null
    const inventoryItemId = typeof b.inventoryItemId === 'string' && b.inventoryItemId ? b.inventoryItemId : null
    if (prepItemId && inventoryItemId) return fail(400, 'Pick a recipe or an inventory item, not both')

    const groupId = typeof b.groupId === 'string' ? b.groupId : ''
    const g = groupId ? await groupWithStation(groupId) : null
    if (!g) return notFound()
    await assertRcWritable(user, g.station.revenueCenterId)

    const container = optText(b.container)
    const par = optText(b.par)
    if (container === false || par === false) return fail(400, 'Keep container and par short')

    let picked: string | null = null
    if (prepItemId) {
      const p = await prisma.prepItem.findUnique({ where: { id: prepItemId }, select: { id: true, name: true, revenueCenterId: true } })
      if (!p) return fail(400, 'That recipe is not on the prep list')
      // This kitchen's recipes or shared ones (no kitchen) — never another kitchen's.
      if (p.revenueCenterId && p.revenueCenterId !== g.station.revenueCenterId) return fail(400, 'That recipe belongs to another kitchen')
      picked = p.name
    } else if (inventoryItemId) {
      const v = await prisma.inventoryItem.findUnique({ where: { id: inventoryItemId }, select: { id: true, itemName: true } })
      if (!v) return fail(400, 'That inventory item is gone')
      picked = v.itemName
    }
    const n = parseName(b.name ?? picked, 'Give the item a name')
    if (!n.ok) return fail(400, n.error)

    const max = await prisma.lineItem.aggregate({ where: { groupId: g.id }, _max: { sortOrder: true } })
    const item = await prisma.lineItem.create({
      data: {
        groupId: g.id, name: n.name, prepItemId, inventoryItemId,
        container: container ?? null, par: par ?? null, sortOrder: (max._max.sortOrder ?? -1) + 1,
      },
      select: SETUP_ITEM_SELECT,
    })
    return NextResponse.json({ item }, { status: 201 })
  } catch (e) {
    return caught(e, 'POST /api/line-checks/items')
  }
}
