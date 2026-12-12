import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession } from '@/lib/auth'
import { caught, fail, notFound, readBody } from '@/lib/checklists/edit-server'
import { parseDishInput } from '@/lib/events/input'
import { costRecipes, eventForWrite, eventResponse } from '@/lib/events/server'
import { recipeAllowedForEvent } from '@/lib/events/view'

export const dynamic = 'force-dynamic'

/** POST — put a dish on the menu: a recipe (Menu or Recipes), or a one-off with its own name. */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireSession('LEAD')
    const ev = await eventForWrite(params.id, user)
    if (!ev) return notFound()
    const p = parseDishInput(await readBody(req), 'create')
    if (!p.ok) return fail(400, p.error)
    const d = p.data

    // Course and diet must be THIS event's — an id from another event is a 404.
    const course = await prisma.eventCourse.findFirst({ where: { id: d.courseId, eventId: ev.id }, select: { id: true } })
    if (!course) return notFound()
    if (d.dietId) {
      const diet = await prisma.eventDiet.findFirst({ where: { id: d.dietId, eventId: ev.id }, select: { id: true } })
      if (!diet) return notFound()
    }

    let name = d.name ?? ''
    let unitLabel = d.unitLabel ?? 'portions'
    if (d.recipeId) {
      const info = (await costRecipes([d.recipeId])).get(d.recipeId)
      if (!info) return fail(400, 'That recipe no longer exists')
      if (!info.isActive) return fail(400, 'That recipe is switched off')
      if (!recipeAllowedForEvent(info.revenueCenterId, ev.revenueCenterId)) return fail(400, 'That recipe belongs to another kitchen')
      name = info.name
      unitLabel = d.unitLabel ?? info.unitLabel
    }

    const max = await prisma.eventDish.aggregate({ where: { eventId: ev.id, courseId: course.id }, _max: { sortOrder: true } })
    await prisma.eventDish.create({
      data: {
        eventId: ev.id, courseId: course.id, sortOrder: (max._max.sortOrder ?? -1) + 1,
        name, recipeId: d.recipeId ?? null,
        // A hand-typed cost only makes sense on a one-off; a recipe is always costed live.
        customCostEach: d.recipeId ? null : d.customCostEach ?? null,
        dietId: d.dietId ?? null, perGuest: d.perGuest ?? 1, qtyOverride: d.qtyOverride ?? null, unitLabel,
      },
    })
    return await eventResponse(ev.id, user, 201)
  } catch (e) {
    return caught(e, 'POST /api/events/[id]/dishes')
  }
}
