import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession } from '@/lib/auth'
import { caught, fail, notFound, readBody } from '@/lib/checklists/edit-server'
import { parseCourseInput } from '@/lib/events/input'
import { eventForWrite, eventResponse } from '@/lib/events/server'

export const dynamic = 'force-dynamic'

/** POST { name, timeMinutes? } — a new course at the end of the menu. */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireSession('LEAD')
    const ev = await eventForWrite(params.id, user)
    if (!ev) return notFound()
    const p = parseCourseInput(await readBody(req), 'create')
    if (!p.ok) return fail(400, p.error)
    const max = await prisma.eventCourse.aggregate({ where: { eventId: ev.id }, _max: { sortOrder: true } })
    await prisma.eventCourse.create({
      data: { eventId: ev.id, name: p.data.name!, timeMinutes: p.data.timeMinutes ?? null, sortOrder: (max._max.sortOrder ?? -1) + 1 },
    })
    return await eventResponse(ev.id, user, 201)
  } catch (e) {
    return caught(e, 'POST /api/events/[id]/courses')
  }
}
