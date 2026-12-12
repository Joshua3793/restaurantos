import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession } from '@/lib/auth'
import { caught, fail, notFound, readBody } from '@/lib/checklists/edit-server'
import { parseJobInput } from '@/lib/events/input'
import { defaultDayOffset } from '@/lib/events/jobs'
import { eventForWrite, eventResponse, loadJobRecipes } from '@/lib/events/server'
import { recipeAllowedForEvent } from '@/lib/events/view'

export const dynamic = 'force-dynamic'

/**
 * POST — a job the chef adds by hand: something typed ("Polish the platters"),
 * or a prep recipe picked from Recipes that the menu does not call for by itself.
 * (The prep the menu DOES need is put on the list automatically — see ensureMenuJobs.)
 */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireSession('LEAD')
    const ev = await eventForWrite(params.id, user)
    if (!ev) return notFound()
    const p = parseJobInput(await readBody(req), 'create')
    if (!p.ok) return fail(400, p.error)
    const d = p.data

    let name = d.name ?? ''
    let shelfLife: number | null = null
    if (d.recipeId) {
      const recipe = await prisma.recipe.findFirst({ where: { id: d.recipeId }, select: { id: true, name: true, type: true, isActive: true, revenueCenterId: true } })
      if (!recipe || !recipe.isActive || recipe.type !== 'PREP') return fail(400, 'Pick a prep recipe')
      if (!recipeAllowedForEvent(recipe.revenueCenterId, ev.revenueCenterId)) return fail(400, 'That recipe belongs to another kitchen')
      const taken = await prisma.eventJob.findFirst({ where: { eventId: ev.id, recipeId: recipe.id }, select: { id: true } })
      if (taken) return fail(409, 'That is already on the prep list')
      name = recipe.name
      shelfLife = (await loadJobRecipes([recipe.id])).get(recipe.id)?.shelfLifeDays ?? null
    }
    if (d.cookId) {
      const cook = await prisma.cook.findFirst({ where: { id: d.cookId, isActive: true }, select: { id: true } })
      if (!cook) return fail(400, 'Pick a cook')
    }

    const max = await prisma.eventJob.aggregate({ where: { eventId: ev.id }, _max: { sortOrder: true } })
    await prisma.eventJob.create({
      data: {
        eventId: ev.id, source: 'MANUAL', recipeId: d.recipeId ?? null, name,
        qtyText: d.qtyText ?? null, dayOffset: d.dayOffset ?? defaultDayOffset(shelfLife),
        byMinutes: d.byMinutes ?? null, cookId: d.cookId ?? null, sortOrder: (max._max.sortOrder ?? -1) + 1,
      },
    })
    return await eventResponse(ev.id, user, 201)
  } catch (e) {
    return caught(e, 'POST /api/events/[id]/jobs')
  }
}
