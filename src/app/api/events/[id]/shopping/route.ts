import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession } from '@/lib/auth'
import { atLeast } from '@/lib/roles'
import { caught, fail, notFound, readBody } from '@/lib/checklists/edit-server'
import { isStatusOnly, parseShopCreate, parseShopInput } from '@/lib/events/input'
import { actorName, eventForWrite, eventResponse } from '@/lib/events/server'

export const dynamic = 'force-dynamic'

type Ctx = { params: { id: string } }

/** POST { customName, qtyText? } — a line the chef types in by hand (something the menu does not name). */
export async function POST(req: NextRequest, { params }: Ctx) {
  try {
    const user = await requireSession('LEAD')
    const ev = await eventForWrite(params.id, user)
    if (!ev) return notFound()
    const p = parseShopCreate(await readBody(req))
    if (!p.ok) return fail(400, p.error)
    await prisma.eventShopItem.create({ data: { eventId: ev.id, ...p.data } })
    return await eventResponse(ev.id, user, 201)
  } catch (e) {
    return caught(e, 'POST /api/events/[id]/shopping')
  }
}

/**
 * PUT — the chef's decision about one line, named by `inventoryItemId` (a line
 * the app suggested) or `rowId` (a hand-typed one):
 *  - picking a status (and nothing else): any sign-in with the kitchen in scope —
 *    the cook who took the delivery marks it Arrived;
 *  - the amount, taking a line off, renaming a typed line: Shift Lead and up.
 * The suggestion itself is never stored — only this decision is. The app never
 * sets a status on its own; this route is the only thing that does.
 */
export async function PUT(req: NextRequest, { params }: Ctx) {
  try {
    const user = await requireSession()
    const ev = await eventForWrite(params.id, user)
    if (!ev) return notFound()
    const p = parseShopInput(await readBody(req))
    if (!p.ok) return fail(400, p.error)
    const d = p.data
    if (!isStatusOnly(d) && !atLeast(user.role, 'LEAD')) return fail(403, 'Only a Shift Lead can change that')
    const stamp = d.status ? { statusByName: actorName(user), statusAt: new Date() } : {}

    if (d.rowId) {
      const row = await prisma.eventShopItem.findFirst({ where: { id: d.rowId, eventId: ev.id }, select: { id: true, inventoryItemId: true } })
      if (!row) return notFound()
      const manual = row.inventoryItemId === null
      if (d.removed && manual) {
        await prisma.eventShopItem.delete({ where: { id: row.id } })
      } else {
        await prisma.eventShopItem.update({
          where: { id: row.id },
          data: {
            ...(d.status ? { status: d.status, ...stamp } : {}),
            ...(d.removed !== undefined ? { removed: d.removed } : {}),
            // A typed line has a name and free-text amount; a suggested one has a number in the item's unit.
            ...(manual
              ? { ...(d.customName !== undefined ? { customName: d.customName } : {}), ...(d.qtyText !== undefined ? { qtyText: d.qtyText } : {}) }
              : d.qtyOverride !== undefined ? { qtyOverride: d.qtyOverride } : {}),
          },
        })
      }
      return await eventResponse(ev.id, user)
    }

    const item = await prisma.inventoryItem.findFirst({ where: { id: d.inventoryItemId! }, select: { id: true } })
    if (!item) return notFound()
    const change = {
      ...(d.status ? { status: d.status, ...stamp } : {}),
      ...(d.qtyOverride !== undefined ? { qtyOverride: d.qtyOverride } : {}),
      ...(d.removed !== undefined ? { removed: d.removed } : {}),
    }
    await prisma.eventShopItem.upsert({
      where: { eventId_inventoryItemId: { eventId: ev.id, inventoryItemId: item.id } },
      create: { eventId: ev.id, inventoryItemId: item.id, ...change },
      update: change,
    })
    return await eventResponse(ev.id, user)
  } catch (e) {
    return caught(e, 'PUT /api/events/[id]/shopping')
  }
}
