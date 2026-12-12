import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession } from '@/lib/auth'
import { caught, fail, notFound, readBody } from '@/lib/checklists/edit-server'
import { parseTimelineInput } from '@/lib/events/input'
import { eventForWrite, eventResponse } from '@/lib/events/server'

export const dynamic = 'force-dynamic'

type Ctx = { params: { id: string; itemId: string } }

/** PATCH { timeMinutes?, title?, note? } */
export async function PATCH(req: NextRequest, { params }: Ctx) {
  try {
    const user = await requireSession('LEAD')
    const ev = await eventForWrite(params.id, user)
    if (!ev) return notFound()
    const item = await prisma.eventTimelineItem.findFirst({ where: { id: params.itemId, eventId: ev.id }, select: { id: true } })
    if (!item) return notFound()
    const p = parseTimelineInput(await readBody(req), 'patch')
    if (!p.ok) return fail(400, p.error)
    if (Object.keys(p.data).length > 0) await prisma.eventTimelineItem.update({ where: { id: item.id }, data: p.data })
    return await eventResponse(ev.id, user)
  } catch (e) {
    return caught(e, 'PATCH /api/events/[id]/timeline/[itemId]')
  }
}

export async function DELETE(_req: NextRequest, { params }: Ctx) {
  try {
    const user = await requireSession('LEAD')
    const ev = await eventForWrite(params.id, user)
    if (!ev) return notFound()
    const item = await prisma.eventTimelineItem.findFirst({ where: { id: params.itemId, eventId: ev.id }, select: { id: true } })
    if (!item) return notFound()
    await prisma.eventTimelineItem.delete({ where: { id: item.id } })
    return await eventResponse(ev.id, user)
  } catch (e) {
    return caught(e, 'DELETE /api/events/[id]/timeline/[itemId]')
  }
}
