import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession } from '@/lib/auth'
import { assertRcWritable } from '@/lib/rc-scope'
import { parseName } from '@/lib/checklists/item-input'
import { caught, fail, notFound, readBody } from '@/lib/checklists/edit-server'
import { groupWithStation } from '@/lib/line-check/setup-server'

export const dynamic = 'force-dynamic'

/** PATCH { name?, isActive? } — rename or remove (soft) a group. Open runs keep their copy. */
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireSession('MANAGER')
    const g = await groupWithStation(params.id)
    if (!g) return notFound()
    await assertRcWritable(user, g.station.revenueCenterId)
    const b = await readBody(req)
    const data: { name?: string; isActive?: boolean } = {}
    if (b.name !== undefined) {
      const n = parseName(b.name, 'Give the group a name')
      if (!n.ok) return fail(400, n.error)
      data.name = n.name
    }
    if (b.isActive !== undefined) {
      if (typeof b.isActive !== 'boolean') return fail(400, 'isActive must be true or false')
      data.isActive = b.isActive
    }
    const group = await prisma.lineGroup.update({ where: { id: g.id }, data, select: { id: true, name: true, isActive: true } })
    return NextResponse.json({ group })
  } catch (e) {
    return caught(e, 'PATCH /api/line-checks/groups/[id]')
  }
}
