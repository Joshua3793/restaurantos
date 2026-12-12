import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession } from '@/lib/auth'
import { caught, fail, notFound, readBody } from '@/lib/checklists/edit-server'
import { parseDietInput } from '@/lib/events/input'
import { eventForWrite, eventResponse } from '@/lib/events/server'

export const dynamic = 'force-dynamic'

type Ctx = { params: { id: string; dietId: string } }

/** PATCH { label?, allergenKey?, count? } */
export async function PATCH(req: NextRequest, { params }: Ctx) {
  try {
    const user = await requireSession('LEAD')
    const ev = await eventForWrite(params.id, user)
    if (!ev) return notFound()
    const diet = await prisma.eventDiet.findFirst({ where: { id: params.dietId, eventId: ev.id }, select: { id: true } })
    if (!diet) return notFound()
    const p = parseDietInput(await readBody(req), 'patch')
    if (!p.ok) return fail(400, p.error)
    if (Object.keys(p.data).length > 0) await prisma.eventDiet.update({ where: { id: diet.id }, data: p.data })
    return await eventResponse(ev.id, user)
  } catch (e) {
    return caught(e, 'PATCH /api/events/[id]/diets/[dietId]')
  }
}

/**
 * DELETE — only a diet with no dishes. Its dishes would otherwise turn into dishes
 * "for everyone" (3 portions becoming 50) without anyone asking for that.
 */
export async function DELETE(_req: NextRequest, { params }: Ctx) {
  try {
    const user = await requireSession('LEAD')
    const ev = await eventForWrite(params.id, user)
    if (!ev) return notFound()
    const diet = await prisma.eventDiet.findFirst({
      where: { id: params.dietId, eventId: ev.id },
      select: { id: true, _count: { select: { dishes: true } } },
    })
    if (!diet) return notFound()
    if (diet._count.dishes > 0) return fail(409, 'Take its dishes off the menu first')
    await prisma.eventDiet.delete({ where: { id: diet.id } })
    return await eventResponse(ev.id, user)
  } catch (e) {
    return caught(e, 'DELETE /api/events/[id]/diets/[dietId]')
  }
}
