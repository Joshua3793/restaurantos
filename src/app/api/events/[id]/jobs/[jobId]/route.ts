import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession } from '@/lib/auth'
import { atLeast } from '@/lib/roles'
import { caught, fail, notFound, readBody } from '@/lib/checklists/edit-server'
import { isTickOnly, parseJobInput } from '@/lib/events/input'
import { actorName, eventForWrite, eventMenuNeeds, eventResponse } from '@/lib/events/server'

export const dynamic = 'force-dynamic'

type Ctx = { params: { id: string; jobId: string } }

/**
 * PATCH — two kinds of change:
 *  - a tick or un-tick ({ done } and nothing else): any sign-in with the kitchen in scope;
 *  - everything else (day, cook, time, amount, name): Shift Lead and up.
 * Each write touches only this one job, so two cooks ticking at once cannot undo each other.
 * A tick never writes a PrepLog and never moves stock.
 */
export async function PATCH(req: NextRequest, { params }: Ctx) {
  try {
    const user = await requireSession()
    const ev = await eventForWrite(params.id, user)
    if (!ev) return notFound()
    const job = await prisma.eventJob.findFirst({ where: { id: params.jobId, eventId: ev.id }, select: { id: true, source: true } })
    if (!job) return notFound()
    const p = parseJobInput(await readBody(req), 'patch')
    if (!p.ok) return fail(400, p.error)
    const d = p.data
    if (Object.keys(d).length === 0) return await eventResponse(ev.id, user)
    if (!isTickOnly(d) && !atLeast(user.role, 'LEAD')) return fail(403, 'Only a Shift Lead can change that')

    if (d.cookId) {
      const cook = await prisma.cook.findFirst({ where: { id: d.cookId, isActive: true }, select: { id: true } })
      if (!cook) return fail(400, 'Pick a cook')
    }
    // A menu job's name and amount text come from the recipe; a typed job has no recipe amount.
    if (job.source === 'MENU') { delete d.name; delete d.qtyText } else delete d.qtyOverride

    const { done, ...rest } = d
    const data = done === undefined ? rest : { ...rest, done, doneAt: done ? new Date() : null, doneByName: done ? actorName(user) : null }
    if (Object.keys(data).length > 0) await prisma.eventJob.update({ where: { id: job.id }, data })
    return await eventResponse(ev.id, user)
  } catch (e) {
    return caught(e, 'PATCH /api/events/[id]/jobs/[jobId]')
  }
}

/** DELETE — a typed job any time; a menu job only once the menu no longer needs it. */
export async function DELETE(_req: NextRequest, { params }: Ctx) {
  try {
    const user = await requireSession('LEAD')
    const ev = await eventForWrite(params.id, user)
    if (!ev) return notFound()
    const job = await prisma.eventJob.findFirst({ where: { id: params.jobId, eventId: ev.id }, select: { id: true, source: true, recipeId: true } })
    if (!job) return notFound()
    if (job.source === 'MENU' && job.recipeId) {
      // It would simply come back on the next load — say so instead.
      const needs = await eventMenuNeeds(ev.id)
      if (needs?.preps.some(n => n.recipeId === job.recipeId && n.qty > 0)) return fail(409, 'The menu still needs this')
    }
    await prisma.eventJob.delete({ where: { id: job.id } })
    return await eventResponse(ev.id, user)
  } catch (e) {
    return caught(e, 'DELETE /api/events/[id]/jobs/[jobId]')
  }
}
