import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession } from '@/lib/auth'
import { caught, fail, notFound, readBody } from '@/lib/checklists/edit-server'
import { parseDishInput } from '@/lib/events/input'
import { eventForWrite, eventResponse } from '@/lib/events/server'

export const dynamic = 'force-dynamic'

type Ctx = { params: { id: string; dishId: string } }

/** PATCH — amount, who it is for, course, order; and for a one-off its name, cost and unit. */
export async function PATCH(req: NextRequest, { params }: Ctx) {
  try {
    const user = await requireSession('LEAD')
    const ev = await eventForWrite(params.id, user)
    if (!ev) return notFound()
    const dish = await prisma.eventDish.findFirst({ where: { id: params.dishId, eventId: ev.id }, select: { id: true, recipeId: true } })
    if (!dish) return notFound()
    const p = parseDishInput(await readBody(req), 'patch')
    if (!p.ok) return fail(400, p.error)
    const d = p.data

    if (d.courseId) {
      const course = await prisma.eventCourse.findFirst({ where: { id: d.courseId, eventId: ev.id }, select: { id: true } })
      if (!course) return notFound()
    }
    if (d.dietId) {
      const diet = await prisma.eventDiet.findFirst({ where: { id: d.dietId, eventId: ev.id }, select: { id: true } })
      if (!diet) return notFound()
    }
    // A recipe dish takes its name and cost from the recipe — those stay untouched.
    if (dish.recipeId !== null) {
      delete d.name
      delete d.customCostEach
    }
    if (Object.keys(d).length > 0) await prisma.eventDish.update({ where: { id: dish.id }, data: d })
    return await eventResponse(ev.id, user)
  } catch (e) {
    return caught(e, 'PATCH /api/events/[id]/dishes/[dishId]')
  }
}

/** DELETE — take the dish off the menu. */
export async function DELETE(_req: NextRequest, { params }: Ctx) {
  try {
    const user = await requireSession('LEAD')
    const ev = await eventForWrite(params.id, user)
    if (!ev) return notFound()
    const dish = await prisma.eventDish.findFirst({ where: { id: params.dishId, eventId: ev.id }, select: { id: true } })
    if (!dish) return notFound()
    await prisma.eventDish.delete({ where: { id: dish.id } })
    return await eventResponse(ev.id, user)
  } catch (e) {
    return caught(e, 'DELETE /api/events/[id]/dishes/[dishId]')
  }
}
