import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession } from '@/lib/auth'
import { caught, fail, notFound, readBody } from '@/lib/checklists/edit-server'
import { todayMarker } from '@/lib/events/dates'
import { parseWrapInput } from '@/lib/events/input'
import { eventForWrite, eventResponse } from '@/lib/events/server'

export const dynamic = 'force-dynamic'

/**
 * POST { actualGuests?, leftoverNote?, changeNote?, done? } — the after-the-event
 * write-up. Opens on the event day. `done: true` marks the event Done;
 * `done: false` reopens it. Nothing here touches stock.
 */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireSession('LEAD')
    const ev = await eventForWrite(params.id, user)
    if (!ev) return notFound()
    const p = parseWrapInput(await readBody(req))
    if (!p.ok) return fail(400, p.error)
    const row = await prisma.event.findUnique({ where: { id: ev.id }, select: { eventDate: true } })
    if (!row) return notFound()
    if (row.eventDate.getTime() > todayMarker().getTime()) return fail(400, 'This opens on the day of the event')

    const { done, ...fields } = p.data
    const data = done === undefined ? fields : { ...fields, status: done ? 'DONE' : 'CONFIRMED', wrappedAt: done ? new Date() : null }
    if (Object.keys(data).length > 0) await prisma.event.update({ where: { id: ev.id }, data })
    return await eventResponse(ev.id, user)
  } catch (e) {
    return caught(e, 'POST /api/events/[id]/wrap-up')
  }
}
